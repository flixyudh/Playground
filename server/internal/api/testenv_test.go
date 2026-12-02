package api

import (
	"bytes"
	"context"
	"database/sql"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib" // registers the "pgx" database/sql driver
	"gorm.io/gorm"

	"flota/server/internal/auth"
	"flota/server/internal/domain"
	"flota/server/internal/mailer"
	"flota/server/internal/storage"
)

// testDSNDefault matches the throwaway Postgres the verification workflow
// starts (pg_ctl on :5433). CI/compose overrides FLOTA_TEST_DATABASE_URL.
const testDSNDefault = "postgres://flota@127.0.0.1:5433/flota?sslmode=disable"

// testEnv is one fresh server: migrated schema, log mailer, S3 stub store.
type testEnv struct {
	DB     *gorm.DB
	Store  *storage.Client
	Mail   *bytes.Buffer
	Srv    *httptest.Server
	Client *http.Client // with a cookie jar (session flows)
}

// testConfig is the standard config every test server gets; security tests
// tweak copies of it (rate limits, swagger) without touching the base.
func testConfig() Config {
	return Config{
		JWTSecret:      "test-secret",
		BaseURL:        "http://test.local",
		Cookie:         auth.CookieOpts{AccessTTL: 15 * time.Minute, RefreshTTL: time.Hour},
		CacheMaxAgeSec: 60,
	}
}

func testEnvFor(t *testing.T) *testEnv {
	t.Helper()
	return testEnvWithConfig(t, testConfig())
}

// testEnvWithConfig builds a server with an explicit Config — used by the
// security tests to enable rate limits or the swagger mount.
func testEnvWithConfig(t *testing.T, cfg Config) *testEnv {
	t.Helper()
	dsn := os.Getenv("FLOTA_TEST_DATABASE_URL")
	if dsn == "" {
		dsn = testDSNDefault
	}
	// Unreachable database skips instead of failing: `go test ./...` stays
	// green in environments without Postgres, and the verification workflow
	// always provides one.
	if !dbReachable(t, dsn) {
		t.Skipf("test database unreachable at %s", dsn)
	}
	resetSchema(t, dsn)
	if err := domain.Migrate(dsn, "../../migrations"); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	gdb, err := domain.Open(dsn)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() {
		if sqlDB, err := gdb.DB(); err == nil {
			sqlDB.Close()
		}
	})

	stub := newS3Stub(t)
	mailBuf := &bytes.Buffer{}
	deps := Deps{
		DB:     gdb,
		Mailer: mailer.New(mailBuf, mailer.FromEnv()),
		Store:  stub.store,
		Cfg:    cfg,
	}
	srv := httptest.NewServer(New(deps))
	t.Cleanup(srv.Close)
	jar, _ := cookiejar.New(nil)
	return &testEnv{
		DB: gdb, Store: stub.store, Mail: mailBuf,
		Srv: srv, Client: &http.Client{Jar: jar, Timeout: 30 * time.Second},
	}
}

// do issues a request through the cookie-jar client (session flows).
func (e *testEnv) do(t *testing.T, method, path string, body io.Reader) *http.Response {
	t.Helper()
	return e.doWith(t, e.Client, method, path, body, nil)
}

// doWith issues a request with an explicit client, body, and headers.
func (e *testEnv) doWith(t *testing.T, client *http.Client, method, path string, body io.Reader, headers map[string]string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, e.Srv.URL+path, body)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	return resp
}

// doJSON issues a JSON request through the jar client and returns status+body.
func (e *testEnv) doJSON(t *testing.T, method, path, body string) (int, []byte) {
	t.Helper()
	resp := e.do(t, method, path, strings.NewReader(body))
	defer resp.Body.Close()
	return resp.StatusCode, readAll(t, resp)
}

func readAll(t *testing.T, resp *http.Response) []byte {
	t.Helper()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	return raw
}

func dbReachable(t *testing.T, dsn string) bool {
	t.Helper()
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return false
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return db.PingContext(ctx) == nil
}

func resetSchema(t *testing.T, dsn string) {
	t.Helper()
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatalf("open for reset: %v", err)
	}
	defer db.Close()
	if _, err := db.Exec(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`); err != nil {
		t.Fatalf("reset schema: %v", err)
	}
}

// s3Stub is a minimal path-style S3: PUT/HEAD/GET/DELETE on /<bucket>/<key>.
// It exists so the presign round-trip is exercised over real HTTP with the
// real aws-sdk-go-v2 client; FLOTA_TEST_S3_ENDPOINT swaps in RustFS.
type s3Stub struct {
	srv     *httptest.Server
	store   *storage.Client
	mu      sync.Mutex
	objects map[string][]byte
}

func newS3Stub(t *testing.T) *s3Stub {
	s := &s3Stub{objects: map[string][]byte{}}
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, "/flota/")
		s.mu.Lock()
		defer s.mu.Unlock()
		switch r.Method {
		case http.MethodPut:
			raw, _ := io.ReadAll(r.Body)
			s.objects[key] = raw
			w.WriteHeader(http.StatusOK)
		case http.MethodHead:
			if _, ok := s.objects[key]; !ok {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Length", strconv.Itoa(len(s.objects[key])))
			w.WriteHeader(http.StatusOK)
		case http.MethodGet:
			raw, ok := s.objects[key]
			if !ok {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Write(raw)
		case http.MethodDelete:
			delete(s.objects, key)
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
	s.srv = httptest.NewServer(mux)
	t.Cleanup(s.srv.Close)
	s.store = storage.New(storage.Config{
		Endpoint: s.srv.URL, AccessKey: "test", SecretKey: "test", Bucket: "flota",
	})
	return s
}
