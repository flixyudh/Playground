package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"flota/server/internal/auth"
)

// releaseUpload mirrors the create-release response for its presigned PUTs.
type releaseUpload struct {
	ID        string `json:"id"`
	Version   string `json:"version"`
	Status    string `json:"status"`
	Artifacts []struct {
		ID        string `json:"id"`
		S3Key     string `json:"s3_key"`
		Kind      string `json:"kind"`
		UploadURL string `json:"upload_url"`
	} `json:"artifacts"`
}

// setupReleaseApp builds an owner + org + host app with a device key and
// returns the env, org slug, app slug, and the plaintext device key.
func setupReleaseApp(t *testing.T, e *testEnv, base string) (orgSlug, appSlug, deviceKey string) {
	t.Helper()
	orgSlug = base + "-org"
	appSlug = base + "-app"

	registerAndLogin(t, e, uniqEmail("rel"))
	createOrgAsCaller(t, e, strings.ToUpper(base)+" Org", orgSlug)

	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps",
		`{"name":"`+appSlug+`","kind":"host","min_host_version":"5.4.0"}`)
	if code != http.StatusCreated {
		t.Fatalf("create app: got %d %s", code, body)
	}

	code, body = e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/device-key", "")
	if code != http.StatusCreated {
		t.Fatalf("mint device key: got %d %s", code, body)
	}
	var minted struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal(body, &minted); err != nil || minted.Key == "" {
		t.Fatalf("device key response: %s (%v)", body, err)
	}
	return orgSlug, appSlug, minted.Key
}

// createAndFillRelease creates a draft on the production channel and uploads
// every artifact through its presigned PUT URL.
func createAndFillRelease(t *testing.T, e *testEnv, orgSlug, appSlug, version string) releaseUpload {
	t.Helper()
	return createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, version, "production")
}

// createAndFillReleaseOnChannel creates a draft on the named channel and
// uploads every artifact through its presigned PUT URL.
func createAndFillReleaseOnChannel(t *testing.T, e *testEnv, orgSlug, appSlug, version, channel string) releaseUpload {
	t.Helper()
	payload := `{"version":"` + version + `","platform":"ios","runtime":"hermes","channel":"` + channel + `",
		"artifacts":[
			{"filename":"mf-manifest.json","kind":"manifest","sha256":"aaa"},
			{"filename":"container.bundle","kind":"container","sha256":"bbb"}
		]}`
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/releases", payload)
	if code != http.StatusCreated {
		t.Fatalf("create release: got %d %s", code, body)
	}
	var rel releaseUpload
	if err := json.Unmarshal(body, &rel); err != nil {
		t.Fatalf("release response: %v", err)
	}
	if rel.Status != "draft" {
		t.Fatalf("release status: want draft, got %s", rel.Status)
	}
	// Immutable key layout check: /org/app/version/platform/runtime/file.
	for _, art := range rel.Artifacts {
		wantPrefix := orgSlug + "/" + appSlug + "/" + version + "/ios/hermes/"
		if !strings.HasPrefix(art.S3Key, wantPrefix) {
			t.Fatalf("artifact key %s lacks prefix %s", art.S3Key, wantPrefix)
		}
		// Upload through the presigned PUT — the core storage flow.
		putReq, err := http.NewRequest(http.MethodPut, art.UploadURL,
			strings.NewReader("bundle-bytes-"+art.Kind))
		if err != nil {
			t.Fatalf("presigned upload request: %v", err)
		}
		putReq.Header.Set("Content-Type", "application/octet-stream")
		resp, err := http.DefaultClient.Do(putReq)
		if err != nil {
			t.Fatalf("presigned upload: %v", err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("presigned upload: status %d", resp.StatusCode)
		}
	}
	return rel
}

// TestReleaseLifecyclePublishRollbackResolve is the spec's end-to-end
// verification: publish v1 → publish v2 (v1 superseded) → rollback to v1 →
// resolve serves v1; objects are never deleted, the pointer moves.
func TestReleaseLifecyclePublishRollbackResolve(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "life")

	v1 := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	v2 := createAndFillRelease(t, e, orgSlug, appSlug, "2.0.0")

	// Publish v1.
	code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v1.ID+"/publish", "")
	if code != http.StatusOK {
		t.Fatalf("publish v1: got %d %s", code, body)
	}
	// Publishing twice is a conflict, not a second pointer move.
	code, _ = e.doJSON(t, "POST", "/api/v1/releases/"+v1.ID+"/publish", "")
	if code != http.StatusConflict {
		t.Fatalf("double publish: want 409, got %d", code)
	}

	// Resolve serves v1 on production.
	res := resolveDevice(t, e, appSlug, deviceKey, "production")
	if res["release"] != "1.0.0" {
		t.Fatalf("resolve v1: %v", res)
	}

	// Publish v2 — channel moves, v1 becomes superseded.
	code, body = e.doJSON(t, "POST", "/api/v1/releases/"+v2.ID+"/publish", "")
	if code != http.StatusOK {
		t.Fatalf("publish v2: got %d %s", code, body)
	}
	res = resolveDevice(t, e, appSlug, deviceKey, "production")
	if res["release"] != "2.0.0" {
		t.Fatalf("resolve v2: %v", res)
	}

	// Rollback v2: metadata-only re-point to v1.
	code, body = e.doJSON(t, "POST", "/api/v1/releases/"+v2.ID+"/rollback", "")
	if code != http.StatusOK {
		t.Fatalf("rollback: got %d %s", code, body)
	}
	res = resolveDevice(t, e, appSlug, deviceKey, "production")
	if res["release"] != "1.0.0" {
		t.Fatalf("resolve after rollback: %v", res)
	}

	// The superseded objects are untouched in storage: both bundles still
	// fetch through the app-scoped bundle route.
	for _, ver := range []string{"1.0.0", "2.0.0"} {
		key := orgSlug + "/" + appSlug + "/" + ver + "/ios/hermes/mf-manifest.json"
		resp := e.doWith(t, e.Client, "GET", "/device/v1/bundles/"+key, nil, deviceHeaders(deviceKey))
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("bundle fetch %s after rollback: got %d (objects must never be deleted)", ver, resp.StatusCode)
		}
		resp.Body.Close()
	}
}

// TestResolveContract pins the resolve JSON contract: entry, integrity.sha256,
// cache — exactly the fields the spec names.
func TestResolveContract(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "contract")
	rel := createAndFillRelease(t, e, orgSlug, appSlug, "3.1.0")

	code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
	if code != http.StatusOK {
		t.Fatalf("publish: got %d %s", code, body)
	}

	res := resolveDevice(t, e, appSlug, deviceKey, "production")

	// The contract: exactly these keys, no more, no fewer.
	want := []string{"app", "release", "channel", "entry", "integrity", "cache"}
	for _, k := range want {
		if _, ok := res[k]; !ok {
			t.Errorf("resolve response missing %q: %v", k, res)
		}
	}
	if len(res) != len(want) {
		t.Errorf("resolve response has extra keys: %v", res)
	}
	entry, _ := res["entry"].(string)
	if entry == "" || !strings.Contains(entry, "mf-manifest.json") {
		t.Errorf("entry must be a presigned manifest URL: %q", entry)
	}
	integrity, _ := res["integrity"].(map[string]any)
	if integrity == nil {
		t.Fatalf("integrity must be an object: %v", res)
	}
	if _, ok := integrity["sha256"]; !ok {
		t.Errorf("integrity.sha256 missing: %v", integrity)
	}
	cache, _ := res["cache"].(map[string]any)
	if cache == nil {
		t.Fatalf("cache must be an object: %v", res)
	}
	if _, ok := cache["maxAgeSec"]; !ok {
		t.Errorf("cache.maxAgeSec missing: %v", cache)
	}
	if res["channel"] != "production" || res["app"] != appSlug {
		t.Errorf("identity fields wrong: %v", res)
	}

	// Manifest fetch through entry returns the stored bytes.
	resp, err := http.Get(entry)
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("entry fetch failed: %v status=%v", err, resp)
	}
	resp.Body.Close()
}

// TestResolveAuthAndMissPaths covers 401 (unknown key / wrong app), 404
// (empty channel → resolve_miss recorded), and 409 (constraint).
func TestResolveAuthAndMissPaths(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "paths")
	anon := &http.Client{Timeout: 30 * time.Second}

	// 401: unknown key.
	resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appSlug, nil,
		deviceHeaders("flota_nope"))
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unknown key: want 401, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 401: no key.
	resp = e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appSlug, nil, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("missing key: want 401, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// 404 with resolve_miss: channel exists as a name but nothing published.
	publishOne(t, e, orgSlug, appSlug, deviceKey, "4.0.0")
	// Empty channel: a custom channel with no pointer (env names are reserved
	// and every app already has them with targets managed by promote/publish).
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels", `{"name":"canary"}`)
	if code != http.StatusCreated {
		t.Fatalf("create channel: got %d %s", code, body)
	}
	resp = e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appSlug+"&channel=canary", nil, deviceHeaders(deviceKey))
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("empty channel: want 404, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// The miss was recorded as a first-class event.
	var missCount int64
	e.DB.Table("analytics_events").Where("app_id::text = ? AND event = 'resolve_miss'", appIDOf(t, e, appSlug)).
		Count(&missCount)
	if missCount == 0 {
		t.Fatalf("resolve_miss not recorded for empty channel")
	}

	// 409: wrong platform.
	resp = e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appSlug+"&platform=android", nil, deviceHeaders(deviceKey))
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("platform mismatch: want 409, got %d", resp.StatusCode)
	}
	resp.Body.Close()
}

// TestAnalyticsIngestIdempotent: the same client event UUID replayed is a
// duplicate, not a second row.
func TestAnalyticsIngestIdempotent(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "ingest")

	eventID := newUUID(t)
	batch := `{"events":[{"id":"` + eventID + `","type":"open","platform":"ios","app_version":"5.4.0"}]}`

	deviceReq := func() (int, []byte) {
		anon := &http.Client{Timeout: 30 * time.Second}
		resp := e.doWith(t, anon, "POST", "/device/v1/events", strings.NewReader(batch), deviceHeaders(deviceKey))
		defer resp.Body.Close()
		return resp.StatusCode, readAll(t, resp)
	}

	code, body := deviceReq()
	if code != http.StatusOK {
		t.Fatalf("ingest: got %d %s", code, body)
	}
	var first struct {
		Accepted   int `json:"accepted"`
		Duplicates int `json:"duplicates"`
	}
	if err := json.Unmarshal(body, &first); err != nil {
		t.Fatalf("ingest response: %v", err)
	}
	if first.Accepted != 1 || first.Duplicates != 0 {
		t.Fatalf("first ingest: %+v", first)
	}

	// Replay the same UUID: duplicate, not accepted.
	code, body = deviceReq()
	if code != http.StatusOK {
		t.Fatalf("replay: got %d %s", code, body)
	}
	var second struct {
		Accepted   int `json:"accepted"`
		Duplicates int `json:"duplicates"`
	}
	if err := json.Unmarshal(body, &second); err != nil {
		t.Fatalf("replay response: %v", err)
	}
	if second.Accepted != 0 || second.Duplicates != 1 {
		t.Fatalf("replay must be idempotent: %+v", second)
	}

	// Aggregate endpoint returns the single ingested event.
	code, body = e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/analytics?metric=open&by=platform", "")
	if code != http.StatusOK {
		t.Fatalf("analytics: got %d %s", code, body)
	}
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatalf("analytics response: %v", err)
	}
	total := 0.0
	for _, r := range rows {
		if c, ok := r["count"].(float64); ok {
			total += c
		}
	}
	if total != 1 {
		t.Fatalf("aggregate count: want 1, got %v (%s)", total, body)
	}
}

// TestDeviceKeyScopedToOneApp: a device key must not resolve another app.
func TestDeviceKeyScopedToOneApp(t *testing.T) {
	e := testEnvFor(t)
	_, _, keyA := setupReleaseApp(t, e, "scoped-a")
	_, appB, _ := setupReleaseApp(t, e, "scoped-b")

	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appB, nil, deviceHeaders(keyA))
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("cross-app key: want 401, got %d", resp.StatusCode)
	}
	resp.Body.Close()
}

// --- helpers ---

func deviceHeaders(key string) map[string]string {
	return map[string]string{auth.APIKeyHeader: key}
}

func resolveDevice(t *testing.T, e *testEnv, appSlug, deviceKey, channel string) map[string]any {
	t.Helper()
	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appSlug+"&channel="+channel, nil, deviceHeaders(deviceKey))
	defer resp.Body.Close()
	raw := readAll(t, resp)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("resolve: status %d body %s", resp.StatusCode, raw)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("resolve json: %v", err)
	}
	return out
}

func publishOne(t *testing.T, e *testEnv, orgSlug, appSlug, deviceKey, version string) {
	t.Helper()
	rel := createAndFillRelease(t, e, orgSlug, appSlug, version)
	code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
	if code != http.StatusOK {
		t.Fatalf("publish %s: got %d %s", version, code, body)
	}
}

func appIDOf(t *testing.T, e *testEnv, appSlug string) string {
	t.Helper()
	var id string
	if err := e.DB.Raw(`SELECT id::text FROM apps WHERE slug = ?`, appSlug).Scan(&id).Error; err != nil || id == "" {
		t.Fatalf("app id for %s: %v (%q)", appSlug, err, id)
	}
	return id
}

func newUUID(t *testing.T) string {
	t.Helper()
	return uuid.NewString()
}
