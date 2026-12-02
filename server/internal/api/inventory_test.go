package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

// resolveAs resolves for a specific device id (touchDevice upserts it).
func resolveAs(t *testing.T, e *testEnv, appSlug, deviceKey, channel, deviceID string) (int, []byte) {
	t.Helper()
	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "GET", "/device/v1/resolve?app="+appSlug+"&channel="+channel+"&deviceId="+deviceID+"&platform=ios", nil, deviceHeaders(deviceKey))
	defer resp.Body.Close()
	return resp.StatusCode, readAll(t, resp)
}

// loginAs logs an existing user in on a fresh cookie jar (a second session).
func loginAs(t *testing.T, e *testEnv, email string) *testEnv {
	t.Helper()
	second := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	code, body := second.doJSON(t, "POST", "/api/v1/auth/login",
		`{"email":"`+email+`","password":"correct horse battery"}`)
	if code != http.StatusOK {
		t.Fatalf("second login: got %d %s", code, body)
	}
	return second
}

// TestDeviceInventoryPaginatedAndScoped: the read route exposes the devices
// resolve already upserts — paginated, app-scoped, and invisible across orgs.
func TestDeviceInventoryPaginatedAndScoped(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "inv")

	rel := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish: got %d %s", code, body)
	}

	// Three devices resolve in sequence, so the third is the most recent.
	deviceIDs := []string{newUUID(t), newUUID(t), newUUID(t)}
	for _, id := range deviceIDs {
		if code, body := resolveAs(t, e, appSlug, deviceKey, "production", id); code != http.StatusOK {
			t.Fatalf("resolve %s: got %d %s", id, code, body)
		}
	}

	// The third device also reports an event attributed to the release —
	// that is the analytics join the inventory's last-release column reads.
	eventBatch := `{"events":[{"id":"` + newUUID(t) + `","type":"open","platform":"ios","app_version":"1.0.0","device_id":"` + deviceIDs[2] + `","release_id":"` + rel.ID + `"}]}`
	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "POST", "/device/v1/events", strings.NewReader(eventBatch), deviceHeaders(deviceKey))
	defer resp.Body.Close()
	if code := resp.StatusCode; code != http.StatusOK {
		t.Fatalf("ingest: got %d %s", code, readAll(t, resp))
	}

	type deviceList struct {
		Devices []struct {
			ID                 string  `json:"id"`
			Platform           string  `json:"platform"`
			LastReleaseVersion *string `json:"last_release_version"`
		} `json:"devices"`
		Total int64 `json:"total"`
	}

	// Pagination: limit=2 keeps the freshest first, offset pages through.
	code, body := e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/devices?limit=2", "")
	if code != http.StatusOK {
		t.Fatalf("list devices: got %d %s", code, body)
	}
	var page1 deviceList
	if err := json.Unmarshal(body, &page1); err != nil {
		t.Fatalf("devices response: %v", err)
	}
	if page1.Total != 3 || len(page1.Devices) != 2 {
		t.Fatalf("page 1: want total 3 len 2, got %+v", page1)
	}
	if page1.Devices[0].ID != deviceIDs[2] || page1.Devices[0].Platform != "ios" {
		t.Fatalf("most recent device first: %+v", page1.Devices[0])
	}
	if page1.Devices[0].LastReleaseVersion == nil || *page1.Devices[0].LastReleaseVersion != "1.0.0" {
		t.Fatalf("resolved release join: %+v", page1.Devices[0])
	}

	code, body = e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/devices?limit=2&offset=2", "")
	if code != http.StatusOK {
		t.Fatalf("page 2: got %d %s", code, body)
	}
	var page2 deviceList
	if err := json.Unmarshal(body, &page2); err != nil {
		t.Fatalf("page 2 response: %v", err)
	}
	if page2.Total != 3 || len(page2.Devices) != 1 || page2.Devices[0].ID != deviceIDs[0] {
		t.Fatalf("page 2: %+v", page2)
	}

	// Out-of-range limit is a 400, not a silent clamp.
	if code, _ := e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/devices?limit=201", ""); code != http.StatusBadRequest {
		t.Fatalf("limit 201: want 400, got %d", code)
	}

	// Tenant containment: another org's owner sees its own (empty) inventory
	// and cannot read this app through their org path.
	other := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, other, uniqEmail("other"))
	createOrgAsCaller(t, other, "Other Org", "other-org")
	if code, body := other.doJSON(t, "POST", "/api/v1/orgs/other-org/apps", `{"name":"other-app","kind":"host"}`); code != http.StatusCreated {
		t.Fatalf("other app: got %d %s", code, body)
	}
	code, body = other.doJSON(t, "GET", "/api/v1/orgs/other-org/apps/other-app/devices", "")
	if code != http.StatusOK {
		t.Fatalf("other org devices: got %d %s", code, body)
	}
	if strings.Contains(string(body), deviceIDs[0]) {
		t.Fatalf("cross-org device leaked: %s", body)
	}
	code, body = other.doJSON(t, "GET", "/api/v1/orgs/other-org/apps/"+appSlug+"/devices", "")
	if code != http.StatusNotFound {
		t.Fatalf("cross-org app devices: want 404, got %d %s", code, body)
	}
}

// TestSessionListAndRevoke: the sessions API lists the caller's sessions
// (current one flagged), revocation kills only the revoked session, and
// another user's session 404s.
func TestSessionListAndRevoke(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("sess")
	registerAndLogin(t, e, email)
	second := loginAs(t, e, email)

	type sessionList struct {
		Sessions []struct {
			ID      string `json:"id"`
			IP      string `json:"ip"`
			Current bool   `json:"current"`
		} `json:"sessions"`
	}

	code, body := second.doJSON(t, "GET", "/api/v1/me/sessions", "")
	if code != http.StatusOK {
		t.Fatalf("list sessions: got %d %s", code, body)
	}
	var list sessionList
	if err := json.Unmarshal(body, &list); err != nil {
		t.Fatalf("sessions response: %v", err)
	}
	if len(list.Sessions) != 2 {
		t.Fatalf("want 2 sessions, got %d (%s)", len(list.Sessions), body)
	}
	current := 0
	for _, s := range list.Sessions {
		if s.Current {
			current++
		}
	}
	if current != 1 {
		t.Fatalf("exactly one current session expected, got %d", current)
	}

	// Revoke the current session from the OTHER client: allowed (it is the
	// same user), and only that session dies.
	var target string
	for _, s := range list.Sessions {
		if s.Current {
			target = s.ID
		}
	}
	code, body = e.doJSON(t, "DELETE", "/api/v1/me/sessions/"+target, "")
	if code != http.StatusOK {
		t.Fatalf("revoke: got %d %s", code, body)
	}
	code, body = second.doJSON(t, "GET", "/api/v1/me", "")
	if code != http.StatusUnauthorized {
		t.Fatalf("revoked session still works: got %d %s", code, body)
	}
	code, body = e.doJSON(t, "GET", "/api/v1/me", "")
	if code != http.StatusOK {
		t.Fatalf("sibling session revoked too: got %d %s", code, body)
	}

	// A session id from another user is a 404, and a malformed id too.
	outsider := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, outsider, uniqEmail("outsider"))
	if code, _ := outsider.doJSON(t, "DELETE", "/api/v1/me/sessions/"+target, ""); code != http.StatusNotFound {
		t.Fatalf("cross-user revoke: want 404, got %d", code)
	}
	if code, _ := outsider.doJSON(t, "DELETE", "/api/v1/me/sessions/not-a-uuid", ""); code != http.StatusNotFound {
		t.Fatalf("malformed id: want 404, got %d", code)
	}
}

// TestAnalyticsChannelFilter: the optional channel param restricts aggregate
// rows to events attributed to releases on that channel.
func TestAnalyticsChannelFilter(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "chan")

	staging := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "1.0.0", "staging")
	prod := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "2.0.0", "production")
	for _, rel := range []releaseUpload{staging, prod} {
		if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", ""); code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
	}

	// Two opens attributed to the staging release, one to production.
	batch := `{"events":[
		{"id":"` + newUUID(t) + `","type":"open","platform":"ios","app_version":"1.0.0","release_id":"` + staging.ID + `"},
		{"id":"` + newUUID(t) + `","type":"open","platform":"ios","app_version":"1.0.0","release_id":"` + staging.ID + `"},
		{"id":"` + newUUID(t) + `","type":"open","platform":"ios","app_version":"2.0.0","release_id":"` + prod.ID + `"}]}`
	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "POST", "/device/v1/events", strings.NewReader(batch), deviceHeaders(deviceKey))
	defer resp.Body.Close()
	if code := resp.StatusCode; code != http.StatusOK {
		t.Fatalf("ingest: got %d %s", code, readAll(t, resp))
	}

	total := func(path string) int64 {
		t.Helper()
		code, body := e.doJSON(t, "GET", path, "")
		if code != http.StatusOK {
			t.Fatalf("analytics %s: got %d %s", path, code, body)
		}
		var rows []map[string]any
		if err := json.Unmarshal(body, &rows); err != nil {
			t.Fatalf("analytics response: %v", err)
		}
		var sum int64
		for _, r := range rows {
			if c, ok := r["count"].(float64); ok {
				sum += int64(c)
			}
		}
		return sum
	}

	base := "/api/v1/orgs/" + orgSlug + "/apps/" + appSlug + "/analytics?metric=open&by=platform"
	if got := total(base); got != 3 {
		t.Fatalf("unfiltered: want 3, got %d", got)
	}
	if got := total(base + "&channel=staging"); got != 2 {
		t.Fatalf("staging filter: want 2, got %d", got)
	}
	if got := total(base + "&channel=production"); got != 1 {
		t.Fatalf("production filter: want 1, got %d", got)
	}
	if got := total(base + "&channel=beta"); got != 0 {
		t.Fatalf("beta filter: want 0, got %d", got)
	}
}
