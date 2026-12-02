// Tests for the rate-limit middleware: 429 + Retry-After after the
// threshold, recovery after refill, and per-key isolation.
package api

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"flota/server/internal/ratelimit"
)

// securityConfig returns a test config with small rate limits.
func securityConfig(authPerMin, devicePerMin int) Config {
	cfg := testConfig()
	cfg.RateLimits.AuthPerMin = authPerMin
	cfg.RateLimits.DevicePerMin = devicePerMin
	return cfg
}

// anonClient issues requests without the session cookie jar.
func anonClient() *http.Client { return &http.Client{Timeout: 30 * time.Second} }

// TestAuthRateLimit429AndRecovery: after the per-IP budget is spent, auth
// requests get 429 with Retry-After; the bucket refills and admits again.
func TestAuthRateLimit429AndRecovery(t *testing.T) {
	e := testEnvWithConfig(t, securityConfig(2, 0))

	// Failed login attempts still count against the bucket — that is the
	// point: the limiter sees the attempt even when the handler rejects it.
	for i := 0; i < 2; i++ {
		code, _ := e.doJSON(t, "POST", "/api/v1/auth/login", `{"email":"x@y.z","password":"nope"}`)
		if code == http.StatusTooManyRequests {
			t.Fatalf("request %d rejected before budget exhausted", i+1)
		}
	}
	code, body := e.doJSON(t, "POST", "/api/v1/auth/login", `{"email":"x@y.z","password":"nope"}`)
	if code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after budget exhausted, got %d (%s)", code, body)
	}
	var out struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(body, &out); err != nil || out.Error == "" {
		t.Fatalf("429 body: %s (%v)", body, err)
	}

	// Recovery: the token bucket refills in real time. A 60/min limiter
	// (1 token/second) rejects immediately after its burst, then admits
	// again once a token has refilled.
	l := ratelimit.NewPerMinute(60)
	for i := 0; i < 60; i++ {
		if ok, _ := l.Allow("recover"); !ok {
			t.Fatalf("unexpected rejection at request %d", i+1)
		}
	}
	if ok, _ := l.Allow("recover"); ok {
		t.Fatalf("expected rejection after burst exhausted")
	}
	time.Sleep(1100 * time.Millisecond) // one token refills per second
	if ok, _ := l.Allow("recover"); !ok {
		t.Fatalf("expected recovery after refill window")
	}
}

// TestAuthRateLimitPerIPIsolation: one IP spending its budget does not
// affect another IP. httptest serves every client from localhost, so the
// per-IP property is proven at the limiter level: distinct keys get distinct
// full buckets, and the exhausted key stays rejected.
func TestAuthRateLimitPerIPIsolation(t *testing.T) {
	e := testEnvWithConfig(t, securityConfig(1, 0))

	code, _ := e.doJSON(t, "POST", "/api/v1/auth/login", `{"email":"a@b.c","password":"nope"}`)
	if code == http.StatusTooManyRequests {
		t.Fatalf("first request rejected")
	}
	code, _ = e.doJSON(t, "POST", "/api/v1/auth/login", `{"email":"a@b.c","password":"nope"}`)
	if code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 for second request from same IP, got %d", code)
	}

	l := ratelimit.NewPerMinute(1)
	if ok, _ := l.Allow("ip-a"); !ok {
		t.Fatalf("ip-a first request rejected")
	}
	if ok, _ := l.Allow("ip-b"); !ok {
		t.Fatalf("ip-b first request rejected — buckets are not isolated")
	}
	if ok, _ := l.Allow("ip-a"); ok {
		t.Fatalf("ip-a second request admitted — budget not enforced")
	}
}

// TestDeviceRateLimit429AndPerKeyIsolation: device endpoints limit per app
// key; one app's exhausted budget leaves another app's untouched, and the
// response carries Retry-After.
func TestDeviceRateLimit429AndPerKeyIsolation(t *testing.T) {
	e := testEnvWithConfig(t, securityConfig(0, 2))

	_, appA, keyA := setupReleaseApp(t, e, "rl-app-a")
	_, appB, keyB := setupReleaseApp(t, e, "rl-app-b")
	anon := anonClient()

	// Exhaust app A's budget. resolve may 4xx (no channel published), but
	// the attempt still counts.
	for i := 0; i < 2; i++ {
		resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appA, nil, deviceHeaders(keyA))
		resp.Body.Close()
		if resp.StatusCode == http.StatusTooManyRequests {
			t.Fatalf("request %d rejected before budget exhausted", i+1)
		}
	}
	resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appA, nil, deviceHeaders(keyA))
	resp.Body.Close()
	if resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429 for app A, got %d", resp.StatusCode)
	}
	if ra := resp.Header.Get("Retry-After"); ra == "" || ra == "0" {
		t.Fatalf("429 missing Retry-After (got %q)", ra)
	}

	// App B still has its own full budget.
	resp2 := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appB, nil, deviceHeaders(keyB))
	resp2.Body.Close()
	if resp2.StatusCode == http.StatusTooManyRequests {
		t.Fatalf("app B limited by app A's budget — per-key isolation broken")
	}
}

// TestDeviceRateLimitZeroDisables: with the device limiter disabled, an
// unauthenticated request reaches auth and gets 401, not 429.
func TestDeviceRateLimitZeroDisables(t *testing.T) {
	e := testEnvWithConfig(t, securityConfig(0, 0))
	anon := anonClient()
	resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app=whatever", nil, nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("missing key with limiter disabled: want 401, got %d", resp.StatusCode)
	}
}
