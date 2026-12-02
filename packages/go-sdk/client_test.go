package flota

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

// testServer is a scripted FLOTA server: a handler the test swaps in plus a
// request log every assertion can inspect.
type testServer struct {
	mu       sync.Mutex
	handler  func(t *testing.T, w http.ResponseWriter, r *http.Request)
	requests []recordedRequest
	srv      *httptest.Server
}

type recordedRequest struct {
	Method string
	Path   string
	Query  string
	Header http.Header
	Body   string
}

func newTestServer(t *testing.T, handler func(t *testing.T, w http.ResponseWriter, r *http.Request)) *testServer {
	t.Helper()
	ts := &testServer{handler: handler}
	ts.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := ""
		if r.Body != nil {
			raw := make([]byte, r.ContentLength)
			_, _ = readFull(r, raw)
			body = string(raw)
		}
		ts.mu.Lock()
		ts.requests = append(ts.requests, recordedRequest{
			Method: r.Method, Path: r.URL.Path, Query: r.URL.RawQuery,
			Header: r.Header.Clone(), Body: body,
		})
		ts.mu.Unlock()
		handler(t, w, r)
	}))
	t.Cleanup(ts.srv.Close)
	return ts
}

func readFull(r *http.Request, buf []byte) (int, error) {
	n := 0
	for n < len(buf) {
		m, err := r.Body.Read(buf[n:])
		n += m
		if err != nil {
			return n, err
		}
	}
	return n, nil
}

func (ts *testServer) count(t *testing.T) int {
	t.Helper()
	ts.mu.Lock()
	defer ts.mu.Unlock()
	return len(ts.requests)
}

func (ts *testServer) last(t *testing.T) recordedRequest {
	t.Helper()
	ts.mu.Lock()
	defer ts.mu.Unlock()
	if len(ts.requests) == 0 {
		t.Fatalf("no requests recorded")
	}
	return ts.requests[len(ts.requests)-1]
}

func newTestClient(t *testing.T, ts *testServer) *Client {
	t.Helper()
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "flota_test_key"})
	if err != nil {
		t.Fatalf("new client: %v", err)
	}
	return c
}

// TestResolveContract pins the SDK's resolve decode against the exact JSON
// the server contract test asserts: keys app, release, channel, entry,
// integrity.sha256, cache.maxAgeSec — no more, no fewer.
func TestResolveContract(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"app":"acme-app","release":"1.2.3","channel":"production",`+
			`"entry":"https://storage.example.com/acme/acme-app/1.2.3/ios/hermes/mf-manifest.json?sig=abc",`+
			`"integrity":{"sha256":"deadbeef"},"cache":{"maxAgeSec":300}}`)
	})
	c := newTestClient(t, ts)

	got, err := c.Resolve(context.Background(), ResolveOptions{App: "acme-app", Platform: "ios", Runtime: "hermes"})
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.App != "acme-app" || got.Release != "1.2.3" || got.Channel != "production" {
		t.Errorf("resolve scalars: %+v", got)
	}
	if got.Integrity.SHA256 != "deadbeef" {
		t.Errorf("integrity.sha256: %q", got.Integrity.SHA256)
	}
	if got.Cache.MaxAgeSec != 300 {
		t.Errorf("cache.maxAgeSec: %d", got.Cache.MaxAgeSec)
	}
	if got.Rollout != nil {
		t.Errorf("100%% (no rollout key) must leave Rollout nil, got %+v", got.Rollout)
	}

	req := ts.last(t)
	if req.Method != http.MethodGet {
		t.Errorf("resolve must be GET, got %s", req.Method)
	}
	if req.Path != "/device/v1/resolve" {
		t.Errorf("resolve path: %s", req.Path)
	}
	if req.Header.Get(APIKeyHeader) != "flota_test_key" {
		t.Errorf("device key header: %q", req.Header.Get(APIKeyHeader))
	}
	for _, want := range []string{"app=acme-app", "platform=ios", "runtime=hermes"} {
		if !contains(req.Query, want) {
			t.Errorf("query missing %q: %s", want, req.Query)
		}
	}
}

func contains(haystack, needle string) bool {
	return len(haystack) >= len(needle) && (haystack == needle ||
		(len(haystack) > 0 && indexOf(haystack, needle) >= 0))
}

func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

// TestResolveRolloutDecode: a partial-rollout resolve response decodes the
// rollout object read-only — the server buckets devices, never the SDK.
func TestResolveRolloutDecode(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"app":"acme-app","release":"2.0.0","channel":"production",`+
			`"entry":"https://storage.example.com/mf-manifest.json?sig=abc",`+
			`"integrity":{"sha256":"deadbeef"},"cache":{"maxAgeSec":300},`+
			`"rollout":{"percentage":25,"in_cohort":true}}`)
	})
	c := newTestClient(t, ts)

	got, err := c.Resolve(context.Background(), ResolveOptions{App: "acme-app"})
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.Rollout == nil {
		t.Fatalf("rollout object must decode, got %+v", got)
	}
	if got.Rollout.Percentage != 25 || !got.Rollout.InCohort {
		t.Errorf("rollout fields: %+v", got.Rollout)
	}
}

// TestResolveErrorPaths covers 401 (unknown key), 404 (resolve miss) and
// 409 (constraint) mapping onto *APIError without retrying.
func TestResolveErrorPaths(t *testing.T) {
	cases := []struct {
		status     int
		body       string
		wantMsg    string
		wantConstr string
	}{
		{401, `{"error":"unknown app key"}`, "unknown app key", ""},
		{404, `{"error":"no published release on channel beta"}`, "no published release on channel beta", ""},
		{409, `{"error":"incompatible release","constraint":"hostVersion >= 5.4.0"}`, "incompatible release", "hostVersion >= 5.4.0"},
	}
	for _, tc := range cases {
		ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(tc.status)
			fmt.Fprint(w, tc.body)
		})
		c := newTestClient(t, ts)
		_, err := c.Resolve(context.Background(), ResolveOptions{App: "acme-app"})
		var apiErr *APIError
		if !asAPIError(err, &apiErr) {
			t.Fatalf("status %d: want *APIError, got %v", tc.status, err)
		}
		if apiErr.StatusCode != tc.status || apiErr.Message != tc.wantMsg || apiErr.Constraint != tc.wantConstr {
			t.Errorf("status %d: got %+v", tc.status, apiErr)
		}
		if ts.count(t) != 1 {
			t.Errorf("status %d must not be retried, got %d attempts", tc.status, ts.count(t))
		}
	}
}

func asAPIError(err error, target **APIError) bool {
	if e, ok := err.(*APIError); ok {
		*target = e
		return true
	}
	return false
}

// TestFetchBundleIntegrity verifies the sha256 check against the resolve
// contract: matching digest passes, mismatch aborts with *IntegrityError.
func TestFetchBundleIntegrity(t *testing.T) {
	bundle := []byte("mf-manifest-bytes")
	wantSHA := sha256Hex(bundle)

	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Write(bundle)
	})
	c := newTestClient(t, ts)

	got, err := c.FetchBundle(context.Background(), ts.srv.URL+"/bundle", wantSHA)
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if string(got) != string(bundle) {
		t.Errorf("bundle bytes: %q", got)
	}

	_, err = c.FetchBundle(context.Background(), ts.srv.URL+"/bundle", "0000000000000000000000000000000000000000000000000000000000000000")
	var intErr *IntegrityError
	if err == nil || !asIntegrityError(err, &intErr) {
		t.Fatalf("want *IntegrityError, got %v", err)
	}
	if intErr.Got != wantSHA {
		t.Errorf("integrity got: %q, want %q", intErr.Got, wantSHA)
	}
}

func asIntegrityError(err error, target **IntegrityError) bool {
	if e, ok := err.(*IntegrityError); ok {
		*target = e
		return true
	}
	return false
}

// TestFetchBundleSendsAppKeyOnDeviceRoutes: same-origin bundle fetches carry
// the device key; presigned storage URLs do not.
func TestFetchBundleSendsAppKeyOnDeviceRoutes(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "x")
	})
	// A second server plays the object storage: same shape, different host.
	storage := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "x")
	})
	c := newTestClient(t, ts)

	if _, err := c.FetchBundle(context.Background(), ts.srv.URL+"/device/v1/bundles/acme/app/1.0/ios/hermes/mf-manifest.json", ""); err != nil {
		t.Fatalf("device bundle fetch: %v", err)
	}
	if got := ts.last(t).Header.Get(APIKeyHeader); got != "flota_test_key" {
		t.Errorf("device bundle must carry app key, got %q", got)
	}

	if _, err := c.FetchBundle(context.Background(), storage.srv.URL+"/presigned/abc", ""); err != nil {
		t.Fatalf("presigned fetch: %v", err)
	}
	if got := storage.last(t).Header.Get(APIKeyHeader); got != "" {
		t.Errorf("presigned URL must not carry the app key, got %q", got)
	}
}

// TestReportIdempotencyWireShape pins the ingest request: events ride as
// {"events":[...]} with client-minted UUID ids, and the server's
// {accepted, duplicates} receipt decodes.
func TestReportIdempotencyWireShape(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"accepted":2,"duplicates":1}`)
	})
	c := newTestClient(t, ts)

	now := time.Now().UTC()
	out, err := c.Report(context.Background(), []Event{
		{ID: "11111111-1111-4111-8111-111111111111", Type: EventOpen, Platform: "ios", AppVersion: "5.4.0"},
		{ID: "22222222-2222-4222-8222-222222222222", Type: EventDownload, Platform: "ios", OccurredAt: &now},
		{ID: "33333333-3333-4333-8333-333333333333", Type: EventResolveMiss, Platform: "android"},
	})
	if err != nil {
		t.Fatalf("report: %v", err)
	}
	if out.Accepted != 2 || out.Duplicates != 1 {
		t.Errorf("receipt: %+v", out)
	}

	var sent struct {
		Events []Event `json:"events"`
	}
	if err := json.Unmarshal([]byte(ts.last(t).Body), &sent); err != nil {
		t.Fatalf("decode sent body: %v", err)
	}
	if len(sent.Events) != 3 {
		t.Fatalf("sent events: %d", len(sent.Events))
	}
	if sent.Events[0].Type != EventOpen || sent.Events[2].Type != EventResolveMiss {
		t.Errorf("event types: %+v", sent.Events)
	}
	if sent.Events[0].ID != "11111111-1111-4111-8111-111111111111" {
		t.Errorf("client event id must ride through unchanged: %q", sent.Events[0].ID)
	}
}

// TestReporterBatchesAndFlushesOnClose: events queued through Add are
// flushed by Close even before the ticker fires, and UUIDs are minted.
func TestReporterBatchesAndFlushesOnClose(t *testing.T) {
	var mu sync.Mutex
	var batches [][]Event
	var ts *testServer
	ts = newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		var sent struct {
			Events []Event `json:"events"`
		}
		// The server wrapper has already consumed r.Body; read the recorded copy.
		if err := json.Unmarshal([]byte(ts.last(t).Body), &sent); err != nil {
			t.Errorf("decode: %v", err)
		}
		mu.Lock()
		batches = append(batches, sent.Events)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"accepted":%d,"duplicates":0}`, len(sent.Events))
	})
	c := newTestClient(t, ts)

	r := NewReporter(c, ReporterOptions{FlushInterval: time.Hour, MaxBatch: 2, QueueSize: 10})
	for i := 0; i < 5; i++ {
		r.Add(Event{Type: EventOpen, Platform: "ios"})
	}
	if err := r.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	total := 0
	for _, b := range batches {
		total += len(b)
		if len(b) > 2 {
			t.Errorf("batch exceeds MaxBatch: %d", len(b))
		}
	}
	if total != 5 {
		t.Errorf("flushed %d events, want 5", total)
	}
	seen := map[string]bool{}
	for _, b := range batches {
		for _, e := range b {
			if e.ID == "" || len(e.ID) != 36 {
				t.Errorf("event id not a minted UUID: %q", e.ID)
			}
			if seen[e.ID] {
				t.Errorf("duplicate event id %q — idempotency broken", e.ID)
			}
			seen[e.ID] = true
		}
	}
}

func readAllBody(r *http.Request) string {
	if r.Body == nil {
		return ""
	}
	buf := make([]byte, r.ContentLength)
	if _, err := readFull(r, buf); err != nil && len(buf) == 0 {
		return ""
	}
	return string(buf)
}

// TestReporterRetriesFailedBatch: a failed flush re-queues its events; the
// next flush sends them again with the same UUIDs (idempotent retry).
func TestReporterRetriesFailedBatch(t *testing.T) {
	fail := true
	var mu sync.Mutex
	var attempts [][]string // event ids of every ingest attempt, pass or fail
	var ts *testServer
	ts = newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		var sent struct {
			Events []Event `json:"events"`
		}
		// The server wrapper has already consumed r.Body; read the recorded copy.
		_ = json.Unmarshal([]byte(ts.last(t).Body), &sent)
		ids := make([]string, len(sent.Events))
		for i, e := range sent.Events {
			ids[i] = e.ID
		}
		mu.Lock()
		attempts = append(attempts, ids)
		failing := fail
		mu.Unlock()
		if failing {
			w.WriteHeader(500)
			fmt.Fprint(w, `{"error":"internal error"}`)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"accepted":1,"duplicates":0}`)
	})
	c := newTestClient(t, ts)

	r := NewReporter(c, ReporterOptions{FlushInterval: 20 * time.Millisecond, QueueSize: 10})
	r.Add(Event{ID: "aaaaaaaa-1111-4111-8111-111111111111", Type: EventInstall, Platform: "ios"})

	// Wait until the first (failing) flush has happened, then let it succeed.
	deadline := time.Now().Add(3 * time.Second)
	for {
		mu.Lock()
		n := len(attempts)
		mu.Unlock()
		if n > 0 || time.Now().After(deadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	mu.Lock()
	fail = false
	mu.Unlock()

	if err := r.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(attempts) < 2 {
		t.Fatalf("expected failed flush then successful retry, got %d attempts", len(attempts))
	}
	first, last := attempts[0], attempts[len(attempts)-1]
	if len(first) != 1 || first[0] != last[0] {
		t.Errorf("retried batch must keep the same client UUID: first %v, last %v", first, last)
	}
}

// TestRetryOn5xxThenSuccess: a 500 is retried with backoff until success.
func TestRetryOn5xxThenSuccess(t *testing.T) {
	n := 0
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		n++
		if n < 3 {
			w.WriteHeader(503)
			fmt.Fprint(w, `{"error":"unavailable"}`)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"app":"a","release":"1.0.0","channel":"production","entry":"https://e/mf-manifest.json","integrity":{"sha256":"x"},"cache":{"maxAgeSec":60}}`)
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", RetryBase: time.Millisecond})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	got, err := c.Resolve(context.Background(), ResolveOptions{App: "a"})
	if err != nil {
		t.Fatalf("resolve after retries: %v", err)
	}
	if got.Release != "1.0.0" || n != 3 {
		t.Errorf("attempts=%d release=%s", n, got.Release)
	}
}

// TestRetryOnTransportError: a dead server surfaces after the retry budget.
func TestRetryOnTransportError(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		t.Errorf("handler must not be reached")
	})
	ts.srv.Close() // nothing is listening anymore
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", MaxRetries: 2, RetryBase: time.Millisecond})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	if _, err := c.Resolve(context.Background(), ResolveOptions{App: "a"}); err == nil {
		t.Fatal("want transport error after retries")
	}
}

// TestContextCancellation: a cancelled context stops the call, including
// during the backoff wait.
func TestContextCancellation(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", RetryBase: time.Second})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, err := c.Resolve(ctx, ResolveOptions{App: "a"}); err == nil {
		t.Fatal("want context error")
	}
}

// TestPluggableHTTPClient: the caller's http.Client is used as-is.
func TestPluggableHTTPClient(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{}`)
	})
	used := false
	hc := &http.Client{Transport: roundTripperFunc(func(r *http.Request) (*http.Response, error) {
		used = true
		return http.DefaultTransport.RoundTrip(r)
	})}
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", HTTPClient: hc})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	if _, err := c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !used {
		t.Error("pluggable http.Client was not used")
	}
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// TestBearerAuthForServerUse: an API-token client sends Authorization
// instead of the device-key header.
func TestBearerAuthForServerUse(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{}`)
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, APIToken: "flota_at_secret"})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	if _, err := c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
		t.Fatalf("resolve: %v", err)
	}
	h := ts.last(t).Header
	if h.Get("Authorization") != "Bearer flota_at_secret" {
		t.Errorf("bearer header: %q", h.Get("Authorization"))
	}
	if h.Get(APIKeyHeader) != "" {
		t.Errorf("device key must not ride along with bearer auth")
	}
}
