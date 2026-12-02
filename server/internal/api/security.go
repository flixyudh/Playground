// Security middleware: security headers on every response, and rate limiting
// on the public auth and device surfaces.
package api

import (
	"math"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"flota/server/internal/domain"
	"flota/server/internal/ratelimit"
)

// securityHeaders is applied to every response, before routing.
func securityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		// HSTS is deliberately omitted: TLS termination (and its header
		// policy) belongs to the reverse proxy — Caddy in production.
		c.Next()
	}
}

// rateLimitMiddleware wraps a limiter: rejected keys get 429 with
// Retry-After (whole seconds, rounded up, at least 1).
func rateLimitMiddleware(l *ratelimit.Limiter, keyOf func(*gin.Context) string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if ok, retryAfter := l.Allow(keyOf(c)); !ok {
			secs := int(math.Ceil(retryAfter.Seconds()))
			if secs < 1 {
				secs = 1
			}
			c.Header("Retry-After", strconv.Itoa(secs))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"error":       "rate limit exceeded",
				"retry_after": secs,
			})
			return
		}
		c.Next()
	}
}

// limiterFor returns a limiter for the configured threshold, or nil when
// limiting is disabled (threshold <= 0).
func limiterFor(perMin int) *ratelimit.Limiter {
	if perMin <= 0 {
		return nil
	}
	return ratelimit.NewPerMinute(perMin)
}

// rateLimitOrNoop builds the limiter for the configured threshold (nil
// limiter = middleware passes through). Tests with a zero-value Config get
// a no-op, keeping existing suites unaffected by limiting.
func (d Deps) rateLimitOrNoop(perMin int, keyOf func(*gin.Context) string) gin.HandlerFunc {
	l := limiterFor(perMin)
	if l == nil {
		return func(c *gin.Context) { c.Next() }
	}
	return rateLimitMiddleware(l, keyOf)
}

// deviceLimit applies the per-app-key limiter; runs after requireAppKey.
func (d Deps) deviceLimit() gin.HandlerFunc {
	return d.rateLimitOrNoop(d.Cfg.RateLimits.DevicePerMin, deviceKey)
}

// ipKey buckets auth requests by client IP.
func ipKey(c *gin.Context) string { return "ip:" + c.ClientIP() }

// deviceKey buckets device requests by the authenticated app key, falling
// back to IP before requireAppKey has resolved an app (those requests are
// rejected by auth anyway; this stops trivial unauthenticated flooding).
func deviceKey(c *gin.Context) string {
	if v, ok := c.Get(ctxApp); ok {
		if app, ok := v.(*domain.App); ok && app != nil {
			return "app:" + app.ID.String()
		}
	}
	return "ip:" + c.ClientIP()
}
