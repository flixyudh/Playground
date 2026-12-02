// Package api wires the Gin router, middleware, and handlers for the FLOTA
// HTTP surface: /api/v1 (dashboard + CLI), /device/v1 (devices), /swagger.
package api

import (
	"os"
	"strconv"
	"time"

	"flota/server/internal/auth"
)

// Config is the runtime configuration the server needs.
type Config struct {
	JWTSecret      string
	BaseURL        string // absolute base for email links
	Cookie         auth.CookieOpts
	CacheMaxAgeSec int
	CookieSecure   bool
}

// FromEnv reads configuration; defaults suit local dev via compose.
func FromEnv() Config {
	secure, _ := strconv.ParseBool(orEnv("FLOTA_COOKIE_SECURE", "false"))
	return Config{
		JWTSecret: orEnv("FLOTA_JWT_SECRET", "dev-only-secret-change-me"),
		BaseURL:   orEnv("FLOTA_BASE_URL", "http://localhost:8080"),
		Cookie: auth.CookieOpts{
			Secure:     secure,
			AccessTTL:  auth.AccessTokenTTL,
			RefreshTTL: refreshTTLFromEnv(),
		},
		CacheMaxAgeSec: intEnv("FLOTA_RESOLVE_CACHE_SEC", 60),
	}
}

func refreshTTLFromEnv() time.Duration {
	days := intEnv("FLOTA_SESSION_DAYS", 30)
	return time.Duration(days) * 24 * time.Hour
}

func orEnv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func intEnv(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}
