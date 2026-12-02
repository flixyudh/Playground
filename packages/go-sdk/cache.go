package flota

import (
	"strings"
	"sync"
	"time"
)

// DefaultResolveTTL bounds how long a successful resolve response is served
// from cache before Resolve consults the network again.
const DefaultResolveTTL = 5 * time.Minute

// resolveEntry is one cached resolve response and the moment it was fetched.
type resolveEntry struct {
	response  ResolveResponse
	fetchedAt time.Time
}

// resolveCache stores last-good resolve responses keyed by the resolve
// options that produced them. Safe for concurrent use.
type resolveCache struct {
	mu      sync.RWMutex
	ttl     time.Duration
	entries map[string]resolveEntry
	now     func() time.Time // swappable in tests
}

func newResolveCache(ttl time.Duration) *resolveCache {
	if ttl == 0 {
		ttl = DefaultResolveTTL
	}
	return &resolveCache{
		ttl:     ttl,
		entries: map[string]resolveEntry{},
		now:     time.Now,
	}
}

// fresh returns the cached response when it is still within TTL.
func (rc *resolveCache) fresh(key string) (ResolveResponse, bool) {
	rc.mu.RLock()
	defer rc.mu.RUnlock()
	e, ok := rc.entries[key]
	if !ok {
		return ResolveResponse{}, false
	}
	return e.response, rc.now().Sub(e.fetchedAt) < rc.ttl
}

// lastGood returns the most recent cached response regardless of age —
// the offline fallback when the network is down.
func (rc *resolveCache) lastGood(key string) (ResolveResponse, bool) {
	rc.mu.RLock()
	defer rc.mu.RUnlock()
	e, ok := rc.entries[key]
	if !ok {
		return ResolveResponse{}, false
	}
	return e.response, true
}

func (rc *resolveCache) put(key string, res ResolveResponse) {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	rc.entries[key] = resolveEntry{response: res, fetchedAt: rc.now()}
}

// resolveCacheKey is the pure cache identity of a resolve request: every
// option that can change the server's answer. The NUL separator keeps
// adjacent empty fields unambiguous.
func resolveCacheKey(opts ResolveOptions) string {
	return strings.Join([]string{
		opts.App, opts.Channel, opts.Platform, opts.Runtime, opts.HostVersion,
	}, "\x00")
}
