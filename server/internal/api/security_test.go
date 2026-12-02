// Tests for security headers (all responses) and swagger gating.
package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	_ "flota/server/docs" // registers SwaggerInfo, as the binary's main does
)

func TestSecurityHeadersOnAllResponses(t *testing.T) {
	r := New(Deps{}) // no routes hit the DB for healthz
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	r.ServeHTTP(w, req)

	h := w.Header()
	for _, tc := range []struct{ key, want string }{
		{"X-Content-Type-Options", "nosniff"},
		{"X-Frame-Options", "DENY"},
		{"Referrer-Policy", "strict-origin-when-cross-origin"},
	} {
		if got := h.Get(tc.key); got != tc.want {
			t.Fatalf("%s: want %q, got %q", tc.key, tc.want, got)
		}
	}
	// HSTS is deliberately absent: TLS termination belongs to the proxy.
	if hsts := h.Get("Strict-Transport-Security"); hsts != "" {
		t.Fatalf("HSTS must not be set by the app, got %q", hsts)
	}

	// And on a 404 — headers are set before routing, so even unmatched
	// routes carry them.
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, httptest.NewRequest(http.MethodGet, "/nope", nil))
	if got := w2.Header().Get("X-Frame-Options"); got != "DENY" {
		t.Fatalf("404 response missing X-Frame-Options, got %q", got)
	}
}

func TestSwaggerDisabledByDefault(t *testing.T) {
	r := New(Deps{Cfg: Config{}}) // EnableSwagger unset
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/swagger/index.html", nil))
	if w.Code != http.StatusNotFound {
		t.Fatalf("swagger disabled: want 404, got %d", w.Code)
	}
}

func TestSwaggerMountedWhenEnabled(t *testing.T) {
	r := New(Deps{Cfg: Config{EnableSwagger: true}})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/swagger/index.html", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("swagger enabled: want 200, got %d", w.Code)
	}
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, httptest.NewRequest(http.MethodGet, "/swagger/doc.json", nil))
	if w2.Code != http.StatusOK {
		t.Fatalf("swagger doc.json: want 200, got %d", w2.Code)
	}
}
