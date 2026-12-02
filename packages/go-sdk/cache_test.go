package flota

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"
)

// resolveOK is a valid MF-2 resolve body; release is parameterized so tests
// can tell which response the server produced.
func resolveOK(release string) string {
	return fmt.Sprintf(`{"app":"a","release":%q,"channel":"production",`+
		`"entry":"https://storage.example.com/a/%s/mf-manifest.json",`+
		`"integrity":{"sha256":"deadbeef"},"cache":{"maxAgeSec":60}}`, release, release)
}

// TestResolveCachesFirstResponse: the second identical resolve is served
// from cache — one HTTP request total, same release payload.
func TestResolveCachesFirstResponse(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, resolveOK("1.0.0"))
	})
	c := newTestClient(t, ts)

	first, err := c.Resolve(context.Background(), ResolveOptions{App: "a"})
	if err != nil {
		t.Fatalf("first resolve: %v", err)
	}
	second, err := c.Resolve(context.Background(), ResolveOptions{App: "a"})
	if err != nil {
		t.Fatalf("second resolve: %v", err)
	}
	if ts.count(t) != 1 {
		t.Errorf("cached resolve must not hit the network, got %d requests", ts.count(t))
	}
	if first.Release != "1.0.0" || second.Release != "1.0.0" {
		t.Errorf("cache served wrong payload: %q then %q", first.Release, second.Release)
	}
}

// TestResolveTTLExpiryRefetches: within TTL the cache answers; after expiry
// Resolve consults the network again and takes the new release.
func TestResolveTTLExpiryRefetches(t *testing.T) {
	release := "1.0.0"
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, resolveOK(release))
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", ResolveTTL: time.Minute})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	cache := c.cache
	base := time.Now()
	cache.now = func() time.Time { return base }

	if _, err = c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
		t.Fatalf("first resolve: %v", err)
	}
	if _, err = c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
		t.Fatalf("cached resolve: %v", err)
	}
	if n := ts.count(t); n != 1 {
		t.Fatalf("within TTL: want 1 request, got %d", n)
	}

	cache.now = func() time.Time { return base.Add(2 * time.Minute) } // past TTL
	release = "2.0.0"
	got, err := c.Resolve(context.Background(), ResolveOptions{App: "a"})
	if err != nil {
		t.Fatalf("expired resolve: %v", err)
	}
	if got.Release != "2.0.0" {
		t.Errorf("after TTL expiry: release %q, want refetched 2.0.0", got.Release)
	}
	if n := ts.count(t); n != 2 {
		t.Errorf("after TTL expiry: want 2 requests, got %d", n)
	}
}

// TestResolveLastGoodOnNetworkFailure: a server that dies after a successful
// resolve still gets answered — with the last cached response, past TTL or
// not. Mirrors the TS DeviceClient's offline fallback.
func TestResolveLastGoodOnNetworkFailure(t *testing.T) {
	var failAll bool
	var mu sync.Mutex
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		failing := failAll
		mu.Unlock()
		if failing {
			w.WriteHeader(503) // exhaust the retry budget fast
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, resolveOK("1.0.0"))
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", RetryBase: time.Millisecond})
	if err != nil {
		t.Fatalf("client: %v", err)
	}

	if _, err = c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
		t.Fatalf("first resolve: %v", err)
	}

	mu.Lock()
	failAll = true
	mu.Unlock()
	got, err := c.Resolve(context.Background(), ResolveOptions{App: "a"})
	if err != nil {
		t.Fatalf("offline resolve: %v — last-good fallback failed", err)
	}
	if got.Release != "1.0.0" {
		t.Errorf("offline fallback release: %q, want last-good 1.0.0", got.Release)
	}
}

// TestResolveOfflineErrorWithoutCache: network failure with nothing cached
// surfaces as *OfflineError, wrapping the transport cause.
func TestResolveOfflineErrorWithoutCache(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		t.Errorf("handler must not be reached")
	})
	ts.srv.Close() // nothing is listening
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", MaxRetries: 1, RetryBase: time.Millisecond})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	_, err = c.Resolve(context.Background(), ResolveOptions{App: "a"})
	var offErr *OfflineError
	if err == nil || !asOfflineError(err, &offErr) {
		t.Fatalf("want *OfflineError, got %v", err)
	}
	if offErr.Err == nil {
		t.Error("OfflineError must wrap the transport cause")
	}
}

// TestResolveAPIErrorNotMaskedByCache: a 404 resolve miss (or any API error)
// must propagate even when a last-good response exists — the server's
// verdict is the truth, not the cache.
func TestResolveAPIErrorNotMaskedByCache(t *testing.T) {
	var failAll bool
	var mu sync.Mutex
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		failing := failAll
		mu.Unlock()
		if failing {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(404)
			fmt.Fprint(w, `{"error":"no published release on channel production"}`)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, resolveOK("1.0.0"))
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", RetryBase: time.Millisecond, ResolveTTL: time.Minute})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	cache := c.cache
	base := time.Now()
	cache.now = func() time.Time { return base }
	if _, err = c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
		t.Fatalf("first resolve: %v", err)
	}
	mu.Lock()
	failAll = true
	mu.Unlock()
	cache.now = func() time.Time { return base.Add(2 * time.Minute) } // past TTL: force the network call
	_, err = c.Resolve(context.Background(), ResolveOptions{App: "a"})
	var apiErr *APIError
	if err == nil || !asAPIError(err, &apiErr) {
		t.Fatalf("want *APIError, got %v", err)
	}
	if apiErr.StatusCode != 404 {
		t.Errorf("status: %d, want 404", apiErr.StatusCode)
	}
}

// TestResolveCacheDisabled: a negative ResolveTTL restores pure pass-through.
func TestResolveCacheDisabled(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, resolveOK("1.0.0"))
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k", ResolveTTL: -1})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, err = c.Resolve(context.Background(), ResolveOptions{App: "a"}); err != nil {
			t.Fatalf("resolve %d: %v", i, err)
		}
	}
	if n := ts.count(t); n != 2 {
		t.Errorf("caching disabled: want 2 requests, got %d", n)
	}
}

// TestResolveCacheKeyDistinctPerOptions: options that change the server's
// answer must never share a cache entry.
func TestResolveCacheKeyDistinctPerOptions(t *testing.T) {
	base := ResolveOptions{App: "a", Channel: "beta", Platform: "ios"}
	other := ResolveOptions{App: "a", Channel: "production", Platform: "ios"}
	if resolveCacheKey(base) == resolveCacheKey(other) {
		t.Error("different channels must map to different cache keys")
	}
	if resolveCacheKey(base) != resolveCacheKey(ResolveOptions{App: "a", Channel: "beta", Platform: "ios"}) {
		t.Error("identical options must map to the same cache key")
	}
	if resolveCacheKey(ResolveOptions{App: "a", Platform: "ios"}) == resolveCacheKey(ResolveOptions{App: "a", HostVersion: "5.4.0", Platform: "ios"}) {
		t.Error("empty vs set hostVersion must not collide")
	}
}

// TestResolveCacheConcurrent: the cache is safe under concurrent resolves.
func TestResolveCacheConcurrent(t *testing.T) {
	ts := newTestServer(t, func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, resolveOK("1.0.0"))
	})
	c, err := NewClient(ClientOptions{BaseURL: ts.srv.URL, DeviceKey: "k"})
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	var wg sync.WaitGroup
	errs := make(chan error, 32)
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := c.Resolve(context.Background(), ResolveOptions{App: "a"})
			if err != nil {
				errs <- err
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Errorf("concurrent resolve: %v", err)
	}
}

func asOfflineError(err error, target **OfflineError) bool {
	if e, ok := err.(*OfflineError); ok {
		*target = e
		return true
	}
	return false
}
