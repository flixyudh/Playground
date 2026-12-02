// Package ratelimit implements an in-process token-bucket rate limiter.
// It deliberately has no external dependency: the deployment target is a
// single VM, so per-process limiting is correct, and a shared external
// limiter (Redis et al.) would be infrastructural overkill.
package ratelimit

import (
	"math"
	"sync"
	"time"
)

// Limiter is a token-bucket keyed by arbitrary string (client IP, app key).
// Safe for concurrent use.
type Limiter struct {
	mu      sync.Mutex
	buckets map[string]*tokenBucket

	tokensPerSecond float64 // refill rate
	burst           float64 // bucket capacity
}

type tokenBucket struct {
	tokens float64
	last   time.Time
}

// NewPerMinute builds a limiter allowing perMinute requests immediately,
// refilling at perMinute/60 tokens per second. perMinute <= 0 panics:
// call sites must decide their policy explicitly.
func NewPerMinute(perMinute int) *Limiter {
	if perMinute <= 0 {
		panic("ratelimit: perMinute must be positive")
	}
	return &Limiter{
		buckets:         map[string]*tokenBucket{},
		tokensPerSecond: float64(perMinute) / 60.0,
		burst:           float64(perMinute),
	}
}

// Allow reports whether key may proceed now. When rejected, it returns the
// duration until the next token becomes available (for Retry-After).
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	b, ok := l.buckets[key]
	if !ok {
		l.buckets[key] = &tokenBucket{tokens: l.burst - 1, last: now}
		return true, 0
	}
	// Refill elapsed time first.
	b.tokens = math.Min(l.burst, b.tokens+now.Sub(b.last).Seconds()*l.tokensPerSecond)
	b.last = now

	if b.tokens >= 1 {
		b.tokens--
		return true, 0
	}
	deficit := 1 - b.tokens
	retryAfter := time.Duration(deficit / l.tokensPerSecond * float64(time.Second))
	return false, retryAfter
}
