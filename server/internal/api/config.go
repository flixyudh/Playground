// Package api wires the Gin router, middleware, and handlers for the FLOTA
// HTTP surface: /api/v1 (dashboard + CLI), /device/v1 (devices), /swagger.
package api

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"time"

	"flota/server/internal/auth"
)

// Environment names for FLOTA_ENV. "dev" is permissive and keeps every
// pre-existing default; "production" enforces the hardening policy.
const (
	EnvDev        = "dev"
	EnvProduction = "production"
)

// DevJWTSecret is the built-in development signing key. Production boot
// refuses it explicitly.
const DevJWTSecret = "dev-only-secret-change-me"

// MinJWTSecretLen is the shortest secret production accepts.
const MinJWTSecretLen = 32

// Config is the runtime configuration the server needs.
type Config struct {
	Env            string // dev | production
	JWTSecret      string
	BaseURL        string // absolute base for email links
	Cookie         auth.CookieOpts
	CacheMaxAgeSec int
	CookieSecure   bool
	EnableSwagger  bool
	RateLimits     RateLimits
}

// RateLimits holds the token-bucket thresholds for the public surfaces,
// configurable via FLOTA_RATE_* env vars.
type RateLimits struct {
	// AuthPerMin limits /api/v1/auth/* per client IP.
	AuthPerMin int
	// DevicePerMin limits /device/v1/* per app key (per IP pre-auth).
	DevicePerMin int
}

// ValidateProduction enforces the production security policy: a JWT secret
// must be set, at least MinJWTSecretLen characters, and must not be the
// dev-only default. Dev is unchanged by this policy.
func (c Config) ValidateProduction() error {
	if c.Env != EnvProduction {
		return nil
	}
	switch {
	case c.JWTSecret == "":
		return errors.New("FLOTA_ENV=production requires FLOTA_JWT_SECRET to be set")
	case c.JWTSecret == DevJWTSecret:
		return errors.New("FLOTA_ENV=production refuses the dev-only JWT secret; set a unique FLOTA_JWT_SECRET (32+ chars)")
	case len(c.JWTSecret) < MinJWTSecretLen:
		return fmt.Errorf("FLOTA_ENV=production requires FLOTA_JWT_SECRET of at least %d characters (got %d)", MinJWTSecretLen, len(c.JWTSecret))
	}
	return nil
}

// FromEnv reads configuration; defaults suit local dev via compose.
func FromEnv() Config {
	secure, _ := strconv.ParseBool(orEnv("FLOTA_COOKIE_SECURE", "false"))
	return Config{
		Env:       envFrom(orEnv("FLOTA_ENV", EnvDev)),
		JWTSecret: orEnv("FLOTA_JWT_SECRET", DevJWTSecret),
		BaseURL:   orEnv("FLOTA_BASE_URL", "http://localhost:8080"),
		Cookie: auth.CookieOpts{
			Secure:     secure,
			AccessTTL:  auth.AccessTokenTTL,
			RefreshTTL: refreshTTLFromEnv(),
		},
		CacheMaxAgeSec: intEnv("FLOTA_RESOLVE_CACHE_SEC", 60),
		EnableSwagger:  os.Getenv("FLOTA_ENABLE_SWAGGER") == "true",
		RateLimits: RateLimits{
			AuthPerMin:   intEnv("FLOTA_RATE_AUTH_PER_MIN", 30),
			DevicePerMin: intEnv("FLOTA_RATE_DEVICE_PER_MIN", 120),
		},
	}
}

// envFrom normalizes FLOTA_ENV; unknown values fall back to dev (and the
// production policy simply does not apply).
func envFrom(v string) string {
	if v == EnvProduction {
		return EnvProduction
	}
	return EnvDev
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
