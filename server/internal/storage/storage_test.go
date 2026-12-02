package storage

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// TestPresignRoundTrip exercises presign → upload → head → presign → fetch
// over real HTTP. Without FLOTA_TEST_S3_ENDPOINT it runs against the
// in-process S3 stub; with it set (compose/RustFS), the same flow runs
// against real RustFS — CI uses the endpoint form.
func TestPresignRoundTrip(t *testing.T) {
	cfg := Config{AccessKey: "test", SecretKey: "test", Bucket: "flota"}
	if ep := os.Getenv("FLOTA_TEST_S3_ENDPOINT"); ep != "" {
		cfg.Endpoint = ep
	} else {
		cfg.Endpoint = newS3StubForStorage(t)
	}
	ctx := context.Background()
	c := New(cfg)

	key := BundleKey("acme", "hostapp", "2026.1.0", "ios", "hermes", "mf-manifest.json")
	payload := []byte(`{"remotes":[],"manifest":"test"}`)

	// Presign → PUT.
	putURL, err := c.PresignPut(ctx, key, "application/json")
	if err != nil {
		t.Fatalf("presign put: %v", err)
	}
	putResp, err := http.NewRequest(http.MethodPut, putURL, bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("presigned put request: %v", err)
	}
	putResp.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(putResp)
	if err != nil {
		t.Fatalf("presigned put: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("presigned put: status %d", resp.StatusCode)
	}

	// Head reports the object present with its size.
	size, exists, err := c.Head(ctx, key)
	if err != nil || !exists {
		t.Fatalf("head after put: exists=%v err=%v", exists, err)
	}
	if size != int64(len(payload)) {
		t.Fatalf("head size: want %d, got %d", len(payload), size)
	}

	// Head on an absent key reports absence, not error.
	if _, exists, err := c.Head(ctx, key+".missing"); err != nil || exists {
		t.Fatalf("head missing: exists=%v err=%v", exists, err)
	}

	// Presign → GET returns the same bytes.
	getURL, err := c.PresignGet(ctx, key)
	if err != nil {
		t.Fatalf("presign get: %v", err)
	}
	resp2, err := http.Get(getURL)
	if err != nil {
		t.Fatalf("presigned get: %v", err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK {
		t.Fatalf("presigned get: status %d", resp2.StatusCode)
	}
	got, _ := io.ReadAll(resp2.Body)
	if !bytes.Equal(got, payload) {
		t.Fatalf("round-trip mismatch: got %q", got)
	}

	// Delete works for the draft-only cleanup path.
	if err := c.Delete(ctx, key); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, exists, _ := c.Head(ctx, key); exists {
		t.Fatal("object still present after delete")
	}
}

// TestBundleKeyLayout pins the immutable key layout the spec requires:
// /org/app/version/platform/runtime/filename.
func TestBundleKeyLayout(t *testing.T) {
	got := BundleKey("acme", "shop", "2026.12.02-1", "android", "jsc", "container.bundle")
	want := "acme/shop/2026.12.02-1/android/jsc/container.bundle"
	if got != want {
		t.Fatalf("key layout: want %s, got %s", want, got)
	}
	if strings.Count(got, "/") != 5 {
		t.Fatalf("key must have 5 segments: %s", got)
	}
}

// TestEnsureBucketCreatesWhenMissing drives EnsureBucket against a fake S3
// that starts with no buckets: the probe must create the configured bucket.
func TestEnsureBucketCreatesWhenMissing(t *testing.T) {
	stub := newBucketStubForStorage(t, nil)
	c := New(Config{Endpoint: stub.url(), AccessKey: "test", SecretKey: "test", Bucket: "flota"})
	if err := c.EnsureBucket(context.Background()); err != nil {
		t.Fatalf("ensure bucket on empty store: %v", err)
	}
	if got := stub.buckets(); !got["flota"] {
		t.Fatalf("bucket flota not created; buckets = %v", got)
	}
}

// TestEnsureBucketIdempotent: an existing bucket must be a no-op, not an
// error — the boot probe runs on every start.
func TestEnsureBucketIdempotent(t *testing.T) {
	stub := newBucketStubForStorage(t, map[string]bool{"flota": true})
	c := New(Config{Endpoint: stub.url(), AccessKey: "test", SecretKey: "test", Bucket: "flota"})
	if err := c.EnsureBucket(context.Background()); err != nil {
		t.Fatalf("ensure bucket on existing bucket: %v", err)
	}
	if n := stub.createCalls(); n != 0 {
		t.Fatalf("CreateBucket called %d times on existing bucket; want 0", n)
	}
}

// TestEnsureBucketUnreachableEndpoint: a dead endpoint must fail loudly with
// the endpoint named — main.go turns this into a fatal boot error.
func TestEnsureBucketUnreachableEndpoint(t *testing.T) {
	c := New(Config{Endpoint: "http://127.0.0.1:1", AccessKey: "test", SecretKey: "test", Bucket: "flota"})
	err := c.EnsureBucket(context.Background())
	if err == nil {
		t.Fatal("expected error for unreachable endpoint, got nil")
	}
	if !strings.Contains(err.Error(), "http://127.0.0.1:1") {
		t.Fatalf("error must name the endpoint, got: %v", err)
	}
}

// newBucketStubForStorage is a minimal path-style S3 covering the calls
// EnsureBucket makes: HeadBucket (404 when absent) and CreateBucket.
// preExisting seeds buckets that already exist.
func newBucketStubForStorage(t *testing.T, preExisting map[string]bool) *bucketStub {
	t.Helper()
	s := &bucketStub{bucketsMap: preExisting}
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		switch r.Method {
		case http.MethodHead:
			if !s.buckets()[name] {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.WriteHeader(http.StatusOK)
		case http.MethodPut:
			s.mu.Lock()
			if s.created == nil {
				s.created = map[string]bool{}
			}
			s.created[name] = true
			s.mu.Unlock()
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	s.srvURL = srv.URL
	return s
}

type bucketStub struct {
	srvURL     string
	mu         sync.Mutex
	bucketsMap map[string]bool
	created    map[string]bool
}

func (s *bucketStub) url() string { return s.srvURL }

func (s *bucketStub) buckets() map[string]bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	merged := map[string]bool{}
	for k, v := range s.bucketsMap {
		merged[k] = v
	}
	for k, v := range s.created {
		merged[k] = v
	}
	return merged
}

func (s *bucketStub) createCalls() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.created)
}

// newS3StubForStorage is a minimal path-style S3 for local round-trips: the
// real aws-sdk client drives it over HTTP exactly like RustFS.
func newS3StubForStorage(t *testing.T) string {
	t.Helper()
	objects := map[string][]byte{}
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, "/flota/")
		switch r.Method {
		case http.MethodPut:
			raw, _ := io.ReadAll(r.Body)
			objects[key] = raw
			w.WriteHeader(http.StatusOK)
		case http.MethodHead:
			raw, ok := objects[key]
			if !ok {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			// S3 HEAD replies carry Content-Length; the presign client reads it.
			w.Header().Set("Content-Length", strconv.Itoa(len(raw)))
			w.WriteHeader(http.StatusOK)
		case http.MethodGet:
			raw, ok := objects[key]
			if !ok {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Write(raw)
		case http.MethodDelete:
			delete(objects, key)
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv.URL
}
