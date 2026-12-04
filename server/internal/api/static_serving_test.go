package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// staticDashboardFixture builds a minimal dashboard dist/: an index.html app
// shell and one hashed asset, the shape rsbuild emits.
func staticDashboardFixture(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "static", "js"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(rel, body string) {
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<!doctype html><html><body><div id=root></div><script src=\"/static/js/app.abc123.js\"></script></body></html>")
	write(filepath.Join("static", "js", "app.abc123.js"), "console.log('flota dashboard')")
	return dir
}

// routerWithDashboard builds the router with FLOTA_DASHBOARD_DIR set to a
// fixture dir and restores the env var afterwards.
func routerWithDashboard(t *testing.T, dir string) *ginTestServer {
	t.Helper()
	t.Setenv("FLOTA_DASHBOARD_DIR", dir)
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	return &ginTestServer{srv: srv}
}

type ginTestServer struct {
	srv *httptest.Server
}

func (s *ginTestServer) get(t *testing.T, path string) (int, string) {
	t.Helper()
	resp, err := http.Get(s.srv.URL + path)
	if err != nil {
		t.Fatalf("GET %s: %v", path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	return resp.StatusCode, string(raw)
}

// TestDashboardServedIndex: / returns the built index.html.
func TestDashboardServedIndex(t *testing.T) {
	s := routerWithDashboard(t, staticDashboardFixture(t))
	status, body := s.get(t, "/")
	if status != http.StatusOK || !strings.Contains(body, "id=root") {
		t.Fatalf("GET /: status %d body %q", status, body)
	}
}

// TestDashboardSPAFallback: a client-side route with no file returns the
// app shell (index.html), so deep links work.
func TestDashboardSPAFallback(t *testing.T) {
	s := routerWithDashboard(t, staticDashboardFixture(t))
	status, body := s.get(t, "/orgs/acme/releases")
	if status != http.StatusOK || !strings.Contains(body, "id=root") {
		t.Fatalf("deep link: status %d body %q", status, body)
	}
}

// TestDashboardAPIPrecedence: API, device, healthz, and swagger routes keep
// absolute precedence over the SPA fallback.
func TestDashboardAPIPrecedence(t *testing.T) {
	s := routerWithDashboard(t, staticDashboardFixture(t))

	status, body := s.get(t, "/healthz")
	if status != http.StatusOK || !strings.Contains(body, `"status":"ok"`) {
		t.Fatalf("/healthz shadowed by SPA fallback: status %d body %q", status, body)
	}

	// Unauthenticated API route: the handler's 401/403 — not index.html.
	status, body = s.get(t, "/api/v1/me")
	if status == http.StatusOK || strings.Contains(body, "id=root") {
		t.Fatalf("/api/v1/me shadowed by SPA fallback: status %d body %q", status, body)
	}

	// Device route: app-key auth rejects, but must not serve the shell.
	status, body = s.get(t, "/device/v1/resolve")
	if status == http.StatusOK || strings.Contains(body, "id=root") {
		t.Fatalf("/device/v1/resolve shadowed by SPA fallback: status %d body %q", status, body)
	}
}

// TestDashboardMissingAsset404: a request for an asset that does not exist
// in the dist dir is a 404, not the shell — only HTML routes fall back.
func TestDashboardMissingAsset404(t *testing.T) {
	s := routerWithDashboard(t, staticDashboardFixture(t))
	status, body := s.get(t, "/static/js/does-not-exist.js")
	if status != http.StatusNotFound {
		t.Fatalf("missing asset: status %d body %q", status, body)
	}
}

// TestDashboardDisabledWhenUnset: without FLOTA_DASHBOARD_DIR the router
// behaves exactly as on master — no static serving at all.
func TestDashboardDisabledWhenUnset(t *testing.T) {
	t.Setenv("FLOTA_DASHBOARD_DIR", "")
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, body := s.get(t, "/")
	if status != http.StatusNotFound {
		t.Fatalf("GET / with dashboard disabled: status %d body %q", status, body)
	}
}

// TestDashboardDisabledWhenDirMissing: a set-but-nonexistent dir must not
// enable the fallback (and must not crash boot).
func TestDashboardDisabledWhenDirMissing(t *testing.T) {
	t.Setenv("FLOTA_DASHBOARD_DIR", "/nonexistent/flota-dashboard")
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, _ := s.get(t, "/")
	if status != http.StatusNotFound {
		t.Fatalf("GET / with missing dashboard dir: status %d", status)
	}
}

// docsFixture builds a minimal Docusaurus build/ output: an index.html home,
// extensionless pages (trailingSlash:false emits intro.html for the URL
// /docs/intro), and a nested directory — the shape the /docs mount serves.
func docsFixture(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "guides"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(rel, body string) {
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<!doctype html><html><body>FLOTA docs home</body></html>")
	write("intro.html", "<!doctype html><html><body>Intro</body></html>")
	write(filepath.Join("guides", "staged-rollouts.html"), "<!doctype html><html><body>Staged rollouts</body></html>")
	return dir
}

// TestDocsServedHomeAndNested: FLOTA_DOCS_DIR serves the site index at /docs
// and real pages — including extensionless URLs resolved to their .html
// files — as-is.
func TestDocsServedHomeAndNested(t *testing.T) {
	dir := docsFixture(t)
	t.Setenv("FLOTA_DOCS_DIR", dir)
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, body := s.get(t, "/docs")
	if status != http.StatusOK || !strings.Contains(body, "docs home") {
		t.Fatalf("GET /docs: status %d body %q", status, body)
	}
	status, body = s.get(t, "/docs/intro")
	if status != http.StatusOK || !strings.Contains(body, "Intro") {
		t.Fatalf("extensionless docs page: status %d body %q", status, body)
	}
	status, body = s.get(t, "/docs/guides/staged-rollouts")
	if status != http.StatusOK || !strings.Contains(body, "Staged rollouts") {
		t.Fatalf("nested docs page: status %d body %q", status, body)
	}
}

// TestDocsNoSPAFallback: a path that misses in the docs build is a real 404 —
// Docusaurus emits real paths, there is nothing to fall back to.
func TestDocsNoSPAFallback(t *testing.T) {
	dir := docsFixture(t)
	t.Setenv("FLOTA_DOCS_DIR", dir)
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, body := s.get(t, "/docs/no/such/page")
	if status != http.StatusNotFound || strings.Contains(body, "docs home") {
		t.Fatalf("docs miss: status %d body %q", status, body)
	}
}

// TestDocsDisabledWhenUnset: without FLOTA_DOCS_DIR the router behaves
// exactly as on master — /docs is an ordinary miss (the dashboard SPA's
// not-found handling when that dir is set).
func TestDocsDisabledWhenUnset(t *testing.T) {
	docsFixture(t) // shape only; the dir is deliberately not mounted
	t.Setenv("FLOTA_DOCS_DIR", "")
	t.Setenv("FLOTA_DASHBOARD_DIR", "")
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, _ := s.get(t, "/docs")
	if status != http.StatusNotFound {
		t.Fatalf("GET /docs with docs disabled: status %d", status)
	}
}

// TestDocsDisabledWhenDirMissing: a set-but-nonexistent dir must not enable
// the mount (and must not crash boot).
func TestDocsDisabledWhenDirMissing(t *testing.T) {
	t.Setenv("FLOTA_DOCS_DIR", "/nonexistent/flota-docs")
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, _ := s.get(t, "/docs")
	if status != http.StatusNotFound {
		t.Fatalf("GET /docs with missing docs dir: status %d", status)
	}
}

// TestDocsPrecedenceOverDashboardFallback: with both dirs set, /docs serves
// the docs mount — the dashboard SPA fallback must not shadow it.
func TestDocsPrecedenceOverDashboardFallback(t *testing.T) {
	t.Setenv("FLOTA_DOCS_DIR", docsFixture(t))
	t.Setenv("FLOTA_DASHBOARD_DIR", staticDashboardFixture(t))
	srv := httptest.NewServer(New(Deps{}))
	t.Cleanup(srv.Close)
	s := &ginTestServer{srv: srv}

	status, body := s.get(t, "/docs")
	if status != http.StatusOK || !strings.Contains(body, "docs home") {
		t.Fatalf("GET /docs shadowed by dashboard fallback: status %d body %q", status, body)
	}
	// Deep dashboard links still hit the SPA.
	status, body = s.get(t, "/acme/apps/checkout/devices")
	if status != http.StatusOK || !strings.Contains(body, "id=root") {
		t.Fatalf("deep dashboard link: status %d body %q", status, body)
	}
}
