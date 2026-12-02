// Tests for the production boot policy: FLOTA_ENV=production rejects a
// missing, short, or dev-default JWT secret at boot; dev is unchanged.
package api

import (
	"strings"
	"testing"
)

func TestValidateProductionAcceptsStrongSecret(t *testing.T) {
	cfg := Config{Env: EnvProduction, JWTSecret: strings.Repeat("x", 32)}
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("32-char secret rejected: %v", err)
	}
}

func TestValidateProductionRejectsMissingSecret(t *testing.T) {
	cfg := Config{Env: EnvProduction, JWTSecret: ""}
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatal("empty secret accepted in production")
	}
}

func TestValidateProductionRejectsShortSecret(t *testing.T) {
	cfg := Config{Env: EnvProduction, JWTSecret: strings.Repeat("x", 31)}
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatal("31-char secret accepted in production")
	}
}

func TestValidateProductionRejectsDevDefaultSecret(t *testing.T) {
	cfg := Config{Env: EnvProduction, JWTSecret: DevJWTSecret}
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatal("dev-default secret accepted in production")
	}
	// Precondition check: the dev default must be refused explicitly, not
	// incidentally by the length rule.
	if len(DevJWTSecret) >= MinJWTSecretLen {
		t.Fatalf("dev default is %d chars — the dedicated default check is what rejects it", len(DevJWTSecret))
	}
}

func TestValidateDevKeepsWorkingUnchanged(t *testing.T) {
	for _, secret := range []string{"", DevJWTSecret, "short", strings.Repeat("x", 32)} {
		cfg := Config{Env: EnvDev, JWTSecret: secret}
		if err := cfg.ValidateProduction(); err != nil {
			t.Fatalf("dev must be unchanged: secret %q rejected: %v", secret, err)
		}
	}
	// Also: an unset FLOTA_ENV normalizes to dev.
	if got := envFrom(""); got != EnvDev {
		t.Fatalf("empty FLOTA_ENV: want dev, got %q", got)
	}
	if got := envFrom("production"); got != EnvProduction {
		t.Fatalf("production FLOTA_ENV: want production, got %q", got)
	}
	if got := envFrom("staging"); got != EnvDev {
		t.Fatalf("unknown FLOTA_ENV falls back to dev, got %q", got)
	}
}

func TestFromEnvReadsNewVariables(t *testing.T) {
	t.Setenv("FLOTA_ENABLE_SWAGGER", "true")
	t.Setenv("FLOTA_RATE_AUTH_PER_MIN", "7")
	t.Setenv("FLOTA_RATE_DEVICE_PER_MIN", "9")
	cfg := FromEnv()
	if !cfg.EnableSwagger {
		t.Fatal("FLOTA_ENABLE_SWAGGER=true not read")
	}
	if cfg.RateLimits.AuthPerMin != 7 || cfg.RateLimits.DevicePerMin != 9 {
		t.Fatalf("rate thresholds: got %+v", cfg.RateLimits)
	}

	t.Setenv("FLOTA_ENABLE_SWAGGER", "false")
	t.Setenv("FLOTA_RATE_AUTH_PER_MIN", "0")
	cfg = FromEnv()
	if cfg.EnableSwagger {
		t.Fatal("FLOTA_ENABLE_SWAGGER=false must disable swagger")
	}
	if cfg.RateLimits.AuthPerMin != 0 {
		t.Fatalf("FLOTA_RATE_AUTH_PER_MIN=0 must disable the limiter, got %d", cfg.RateLimits.AuthPerMin)
	}
}
