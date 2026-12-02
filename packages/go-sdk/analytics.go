package flota

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log"
	"sync"
	"time"
)

// Event types accepted by the server's analytics ingest. They mirror
// server/internal/domain event constants; the server rejects unknown types.
const (
	EventOpen        = "open"
	EventDownload    = "download"
	EventInstall     = "install"
	EventRollback    = "rollback"
	EventResolveMiss = "resolve_miss"
)

// DefaultFlushInterval is how often the background reporter drains its queue.
const DefaultFlushInterval = 10 * time.Second

// DefaultMaxBatch is the largest number of events one ingest call carries.
const DefaultMaxBatch = 50

// Event is one analytics event. ID is a client-minted UUIDv4 that makes
// ingest idempotent: replaying the same ID is a server-side duplicate, never
// a second row. Callers may set ID explicitly; empty IDs are minted on Add.
type Event struct {
	ID         string          `json:"id"`
	Type       string          `json:"type"`
	DeviceID   string          `json:"device_id,omitempty"`
	ReleaseID  string          `json:"release_id,omitempty"`
	Platform   string          `json:"platform,omitempty"`
	AppVersion string          `json:"app_version,omitempty"`
	OccurredAt *time.Time      `json:"occurred_at,omitempty"`
	Payload    json.RawMessage `json:"payload,omitempty"`
}

// Reporter batches events and flushes them to POST /device/v1/events in a
// background goroutine. Flush is idempotent end to end: every event carries
// a stable client UUID, so a retry after a partial flush cannot double-count.
type Reporter struct {
	client    *Client
	interval  time.Duration
	maxBatch  int
	logger    *log.Logger // nil = silent; failures must surface, not vanish
	queue     chan Event
	done      chan struct{}
	closeOnce sync.Once
	wg        sync.WaitGroup

	flush func(ctx context.Context, events []Event) error // swappable in tests
}

// ReporterOptions configures a Reporter. Zero values fall back to defaults.
type ReporterOptions struct {
	// FlushInterval between background drains. 0 means DefaultFlushInterval.
	FlushInterval time.Duration
	// MaxBatch caps events per ingest call. 0 means DefaultMaxBatch.
	MaxBatch int
	// Logger receives flush failures; nil discards them.
	Logger *log.Logger
	// QueueSize bounds the buffered event queue. 0 means 1000.
	QueueSize int
}

// NewReporter starts background reporting on the given client. Stop with
// Close, which flushes whatever remains before returning.
func NewReporter(client *Client, opts ReporterOptions) *Reporter {
	size := opts.QueueSize
	if size == 0 {
		size = 1000
	}
	interval := opts.FlushInterval
	if interval == 0 {
		interval = DefaultFlushInterval
	}
	maxBatch := opts.MaxBatch
	if maxBatch == 0 {
		maxBatch = DefaultMaxBatch
	}
	r := &Reporter{
		client:   client,
		interval: interval,
		maxBatch: maxBatch,
		logger:   opts.Logger,
		queue:    make(chan Event, size),
		done:     make(chan struct{}),
		flush:    client.reportBatch,
	}
	r.wg.Add(1)
	go r.loop()
	return r
}

// Add queues one event, minting its idempotency UUID when absent. It never
// blocks the caller: when the queue is full the event is dropped and the
// failure is logged — analytics must not stall the host app.
func (r *Reporter) Add(e Event) {
	if e.ID == "" {
		id, err := newEventUUID()
		if err != nil {
			r.logf("flota: mint event uuid: %v", err)
			return
		}
		e.ID = id
	}
	select {
	case r.queue <- e:
	default:
		r.logf("flota: analytics queue full, dropping event %s (%s)", e.ID, e.Type)
	}
}

// Close stops the background loop and flushes everything remaining, in
// MaxBatch-sized batches. It is idempotent and safe to call from only one
// goroutine at a time.
func (r *Reporter) Close() error {
	var err error
	r.closeOnce.Do(func() {
		close(r.done)
		r.wg.Wait()
		// Drain whatever the loop left behind, synchronously, batch by batch.
		for {
			flushErr := r.flushQueued()
			if err == nil {
				err = flushErr
			}
			if flushErr != nil {
				break // requeued events cannot drain if the server is down
			}
			if len(r.queue) == 0 {
				break
			}
		}
	})
	return err
}

// loop drains the queue every interval until Close.
func (r *Reporter) loop() {
	defer r.wg.Done()
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	for {
		select {
		case <-r.done:
			return
		case <-ticker.C:
			if err := r.flushQueued(); err != nil {
				r.logf("flota: analytics flush: %v", err)
			}
		}
	}
}

// flushQueued moves up to maxBatch events out of the queue and reports them.
// Events that fail to send are re-queued (front of the batch order) so a
// later flush retries them; their UUIDs keep the retry idempotent.
func (r *Reporter) flushQueued() error {
	batch := make([]Event, 0, r.maxBatch)
drain:
	for len(batch) < r.maxBatch {
		select {
		case e := <-r.queue:
			batch = append(batch, e)
		default:
			break drain
		}
	}
	if len(batch) == 0 {
		return nil
	}
	if err := r.flush(context.Background(), batch); err != nil {
		r.requeue(batch)
		return err
	}
	return nil
}

// requeue puts unsent events back, dropping only if the queue filled up
// meanwhile (the drop is logged, never silent).
func (r *Reporter) requeue(batch []Event) {
	for _, e := range batch {
		select {
		case r.queue <- e:
		default:
			r.logf("flota: analytics queue full on requeue, dropping event %s", e.ID)
		}
	}
}

// reportBatch POSTs one batch to the ingest endpoint.
func (c *Client) reportBatch(ctx context.Context, events []Event) error {
	if len(events) == 0 {
		return nil
	}
	body, err := json.Marshal(map[string]any{"events": events})
	if err != nil {
		return fmt.Errorf("flota: encode events: %w", err)
	}
	var out IngestResponse
	if err := c.do(ctx, "POST", "/device/v1/events", nil, body, &out); err != nil {
		return err
	}
	return nil
}

// IngestResponse mirrors the server's ingest reply.
type IngestResponse struct {
	Accepted   int `json:"accepted"`
	Duplicates int `json:"duplicates"`
}

// Report sends a batch synchronously for callers that want the receipt.
// Event IDs must be set (or minted via Add) — the server dedupes on them.
func (c *Client) Report(ctx context.Context, events []Event) (*IngestResponse, error) {
	for i, e := range events {
		if e.ID == "" {
			return nil, fmt.Errorf("flota: events[%d].ID is required for idempotent ingest", i)
		}
	}
	var out IngestResponse
	body, err := json.Marshal(map[string]any{"events": events})
	if err != nil {
		return nil, fmt.Errorf("flota: encode events: %w", err)
	}
	if err := c.do(ctx, "POST", "/device/v1/events", nil, body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// newEventUUID mints a random UUIDv4 without external dependencies.
func newEventUUID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40 // version 4
	b[8] = (b[8] & 0x3f) | 0x80 // variant 10
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

func (r *Reporter) logf(format string, args ...any) {
	if r.logger != nil {
		r.logger.Printf(format, args...)
	}
}
