package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// setRollout PATCHes a channel's rollout percentage through the owner
// session and returns status + body.
func setRollout(t *testing.T, e *testEnv, orgSlug, appSlug, channel string, pct int) (int, []byte) {
	t.Helper()
	return e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/"+channel,
		`{"rollout_percentage":`+itoa(pct)+`}`)
}

func itoa(n int) string {
	return strings.TrimSpace((func() string { b, _ := json.Marshal(n); return string(b) })())
}

// channelRollout reads a channel's rollout_percentage straight from the DB.
func channelRollout(t *testing.T, e *testEnv, appSlug, channel string) int {
	t.Helper()
	var pct int
	if err := e.DB.Raw(`SELECT c.rollout_percentage FROM channels c WHERE c.name = ? AND c.app_id = (SELECT id FROM apps WHERE slug = ?)`,
		channel, appSlug).Scan(&pct).Error; err != nil {
		t.Fatalf("channel rollout %s: %v", channel, err)
	}
	return pct
}

// TestChannelRolloutPatch pins the route: open permissions (OD-2), the
// clamping guard, and persistence.
func TestChannelRolloutPatch(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "rollout")

	// Owner (admin-or-above) sets a legal percentage.
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 25); code != http.StatusOK {
		t.Fatalf("set rollout: got %d %s", code, body)
	}
	if got := channelRollout(t, e, appSlug, "production"); got != 25 {
		t.Fatalf("rollout not persisted: want 25, got %d", got)
	}

	// Boundaries are legal.
	for _, pct := range []int{0, 100} {
		if code, body := setRollout(t, e, orgSlug, appSlug, "production", pct); code != http.StatusOK {
			t.Fatalf("set rollout %d: got %d %s", pct, code, body)
		}
	}

	// Out of range is rejected — nothing persisted.
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 101); code != http.StatusBadRequest {
		t.Fatalf("101 must be rejected: got %d %s", code, body)
	}
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", -1); code != http.StatusBadRequest {
		t.Fatalf("-1 must be rejected: got %d %s", code, body)
	}
	if got := channelRollout(t, e, appSlug, "production"); got != 100 {
		t.Fatalf("rejected patch must not persist: want 100, got %d", got)
	}

	// Unknown channel → 404.
	if code, _ := setRollout(t, e, orgSlug, appSlug, "canary", 10); code != http.StatusNotFound {
		t.Fatalf("unknown channel: want 404, got %d", code)
	}

	// Member role patches fine — open permissions, 200 inside their own org.
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/invitations",
		`{"email":"`+uniqEmail("member")+`","role":"member"}`)
	if code != http.StatusCreated {
		t.Fatalf("invite member: got %d %s", code, body)
	}
	invToken := extractInvitationToken(t, e.Mail.String())
	member := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, member, uniqEmail("member"))
	if code, body = member.doJSON(t, "POST", "/api/v1/invitations/accept", `{"token":"`+invToken+`"}`); code != http.StatusOK {
		t.Fatalf("accept invitation: got %d %s", code, body)
	}
	code, body = member.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production",
		`{"rollout_percentage":50}`)
	if code != http.StatusOK {
		t.Fatalf("member rollout patch: want 200, got %d %s", code, body)
	}
	if got := channelRollout(t, e, appSlug, "production"); got != 50 {
		t.Fatalf("member patch not persisted: want 50, got %d", got)
	}
}

// TestResolveRolloutCohorts is the end-to-end staged rollout: publish v1,
// publish v2 at 0% (dark launch), raise to partial, then to 100 — devices
// never 404 while a previous release exists, and raising the percentage
// only adds cohort devices.
func TestResolveRolloutCohorts(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "cohort")

	v1 := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v1.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish v1: got %d %s", code, body)
	}
	v2 := createAndFillRelease(t, e, orgSlug, appSlug, "2.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v2.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish v2: got %d %s", code, body)
	}

	// 100% default: every device resolves v2, and the response carries no
	// rollout key — byte-identical to the pre-rollout contract.
	res := resolveDevice(t, e, appSlug, deviceKey, "production")
	if res["release"] != "2.0.0" {
		t.Fatalf("100%% default: want 2.0.0, got %v", res["release"])
	}
	if _, has := res["rollout"]; has {
		t.Fatalf("100%% default must omit rollout key: %v", res)
	}

	// 0%: dark launch — v2 pointer set, devices resolve v1 (not 404).
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 0); code != http.StatusOK {
		t.Fatalf("set 0%%: got %d %s", code, body)
	}
	res = resolveDevice(t, e, appSlug, deviceKey, "production")
	if res["release"] != "1.0.0" {
		t.Fatalf("0%% must serve previous release, got %v", res)
	}
	rollout, _ := res["rollout"].(map[string]any)
	if rollout == nil || rollout["percentage"].(float64) != 0 {
		t.Fatalf("0%% resolve must surface rollout state: %v", res)
	}

	// Partial: cohort devices get v2, others v1; raising only adds devices.
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 50); code != http.StatusOK {
		t.Fatalf("set 50%%: got %d %s", code, body)
	}
	relID := releaseIDOf(t, e, appSlug, "2.0.0")
	inCohort, outCohort := 0, 0
	for i := 0; i < 200; i++ {
		devID := uuid.NewMD5(uuid.NameSpaceOID, []byte("cohort-probe-"+itoa(i))).String()
		res := resolveDeviceAs(t, e, appSlug, deviceKey, "production", devID)
		if res["release"] == "2.0.0" {
			inCohort++
		} else if res["release"] == "1.0.0" {
			outCohort++
		} else {
			t.Fatalf("partial rollout must never 404 or serve anything else: %v", res)
		}
	}
	if inCohort == 0 || outCohort == 0 {
		t.Fatalf("50%% rollout split failed: %d in, %d out", inCohort, outCohort)
	}
	// Roughly half — sha256 uniformity keeps 200 probes within [60, 140].
	if inCohort < 60 || inCohort > 140 {
		t.Fatalf("50%% rollout cohort size %d/200 outside [60,140]", inCohort)
	}
	_ = relID

	// Device stability: the same device id resolves the same release across
	// repeats at a fixed percentage.
	first := resolveDeviceAs(t, e, appSlug, deviceKey, "production", "33333333-4444-7555-8666-777777777777")
	for i := 0; i < 5; i++ {
		again := resolveDeviceAs(t, e, appSlug, deviceKey, "production", "33333333-4444-7555-8666-777777777777")
		if again["release"] != first["release"] {
			t.Fatalf("device flipped cohorts: %v then %v", first["release"], again["release"])
		}
	}

	// Back to 100%: everyone gets v2 again.
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 100); code != http.StatusOK {
		t.Fatalf("set 100%%: got %d %s", code, body)
	}
	res = resolveDevice(t, e, appSlug, deviceKey, "production")
	if res["release"] != "2.0.0" {
		t.Fatalf("100%% must serve target again, got %v", res)
	}
}

// TestResolveRolloutFirstReleaseNoFallback: a partial rollout on a channel
// with no earlier servable release leaves out-of-cohort devices with a 404
// resolve_miss — there is nothing older to serve.
func TestResolveRolloutFirstReleaseNoFallback(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "firstrel")

	rel := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish: got %d %s", code, body)
	}
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 0); code != http.StatusOK {
		t.Fatalf("set 0%%: got %d %s", code, body)
	}
	resp := e.doWith(t, &http.Client{Timeout: 30 * time.Second}, "GET",
		"/device/v1/resolve?app="+appSlug+"&channel=production", nil, deviceHeaders(deviceKey))
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("0%% with no fallback: want 404 resolve_miss, got %d", resp.StatusCode)
	}
}

// TestResolveRolloutContractShape: at a partial rollout the response adds
// exactly one rollout key with percentage + in_cohort.
func TestResolveRolloutContractShape(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "shape")

	v1 := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	v2 := createAndFillRelease(t, e, orgSlug, appSlug, "2.0.0")
	for _, rel := range []releaseUpload{v1, v2} {
		if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", ""); code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
	}
	if code, body := setRollout(t, e, orgSlug, appSlug, "production", 50); code != http.StatusOK {
		t.Fatalf("set 50%%: got %d %s", code, body)
	}

	res := resolveDevice(t, e, appSlug, deviceKey, "production")
	// Exactly the six contract keys plus rollout.
	if len(res) != 7 {
		t.Fatalf("partial rollout response keys: %v", res)
	}
	rollout, ok := res["rollout"].(map[string]any)
	if !ok {
		t.Fatalf("rollout must be an object: %v", res)
	}
	if _, ok := rollout["percentage"]; !ok {
		t.Errorf("rollout.percentage missing: %v", rollout)
	}
	if _, ok := rollout["in_cohort"]; !ok {
		t.Errorf("rollout.in_cohort missing: %v", rollout)
	}
	if len(rollout) != 2 {
		t.Errorf("rollout has extra keys: %v", rollout)
	}
}

// --- helpers ---

func releaseIDOf(t *testing.T, e *testEnv, appSlug, version string) string {
	t.Helper()
	var id string
	if err := e.DB.Raw(`SELECT id::text FROM releases WHERE app_id = (SELECT id FROM apps WHERE slug = ?) AND version = ?`,
		appSlug, version).Scan(&id).Error; err != nil || id == "" {
		t.Fatalf("release id %s: %v", version, err)
	}
	return id
}

// resolveDeviceAs resolves with an explicit deviceId query param.
func resolveDeviceAs(t *testing.T, e *testEnv, appSlug, deviceKey, channel, deviceID string) map[string]any {
	t.Helper()
	an := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, an, "GET", "/device/v1/resolve?app="+appSlug+"&channel="+channel+"&deviceId="+deviceID,
		nil, deviceHeaders(deviceKey))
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
