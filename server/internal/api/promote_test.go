package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"flota/server/internal/domain"
)

// promoteTo issues a promote request through the owner session.
func promoteTo(t *testing.T, e *testEnv, orgSlug, appSlug, releaseID, env string) (int, []byte) {
	t.Helper()
	return e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/releases/"+releaseID+"/promote", `{"to":"`+env+`"}`)
}

// promoteResponse mirrors the fields the promote route returns.
type promoteResponse struct {
	ID                    string  `json:"id"`
	Version               string  `json:"version"`
	Status                string  `json:"status"`
	ReleaseChannel        string  `json:"release_channel"`
	PromotedFromReleaseID *string `json:"promoted_from_release_id"`
}

// channelTargetOf reads a channel's target release id straight from the DB.
func channelTargetOf(t *testing.T, e *testEnv, appSlug, channel string) *string {
	t.Helper()
	var target *string
	if err := e.DB.Raw(`SELECT c.target_release_id::text FROM channels c WHERE c.name = ? AND c.app_id = (SELECT id FROM apps WHERE slug = ?)`,
		channel, appSlug).Scan(&target).Error; err != nil {
		t.Fatalf("channel target %s: %v", channel, err)
	}
	return target
}

// TestPromoteAcrossEnvironments is the Tier 1 end-to-end: publish to staging
// and production independently, promote staging→beta→production, and verify
// artifact sharing, provenance, pointer moves, and per-environment resolves.
func TestPromoteAcrossEnvironments(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, deviceKey := setupReleaseApp(t, e, "promo")

	// 1.0.0 published on staging; 2.0.0 published on production.
	v1 := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "1.0.0", "staging")
	v2 := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "2.0.0", "production")
	for _, rel := range []releaseUpload{v1, v2} {
		if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", ""); code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
	}

	// Each environment serves its own target.
	for channel, want := range map[string]string{"staging": "1.0.0", "production": "2.0.0"} {
		if got := resolveDevice(t, e, appSlug, deviceKey, channel)["release"]; got != want {
			t.Fatalf("resolve %s: want %s, got %v", channel, want, got)
		}
	}

	// Promote staging 1.0.0 → beta.
	code, body := promoteTo(t, e, orgSlug, appSlug, v1.ID, "beta")
	if code != http.StatusCreated {
		t.Fatalf("promote staging→beta: got %d %s", code, body)
	}
	var promoted promoteResponse
	if err := json.Unmarshal(body, &promoted); err != nil {
		t.Fatalf("promote response: %v", err)
	}
	if promoted.ID == v1.ID || promoted.ReleaseChannel != "beta" || promoted.Status != "published" {
		t.Fatalf("promoted row wrong: %+v", promoted)
	}
	if promoted.PromotedFromReleaseID == nil || *promoted.PromotedFromReleaseID != v1.ID {
		t.Fatalf("provenance wrong: %+v", promoted)
	}

	// Artifact objects are shared, not copied: same s3_keys, same object bytes,
	// and the store recorded no new writes.
	srcArts, dstArts := []domain.ReleaseArtifact{}, []domain.ReleaseArtifact{}
	e.DB.Where("release_id = ?", v1.ID).Order("s3_key").Find(&srcArts)
	e.DB.Where("release_id = ?", promoted.ID).Order("s3_key").Find(&dstArts)
	if len(srcArts) == 0 || len(srcArts) != len(dstArts) {
		t.Fatalf("artifact rows: src %d dst %d", len(srcArts), len(dstArts))
	}
	for i := range srcArts {
		if srcArts[i].S3Key != dstArts[i].S3Key || srcArts[i].SHA256 != dstArts[i].SHA256 {
			t.Fatalf("artifact %d not shared: %v vs %v", i, srcArts[i], dstArts[i])
		}
	}
	if len(srcArts) > 0 && srcArts[0].ID == dstArts[0].ID {
		t.Fatal("artifact rows must be new rows, not repointed source rows")
	}

	// The beta pointer moved to the promoted release; staging still targets v1.
	if got := channelTargetOf(t, e, appSlug, "beta"); got == nil || *got != promoted.ID {
		t.Fatalf("beta pointer: want %s, got %v", promoted.ID, got)
	}
	if got := channelTargetOf(t, e, appSlug, "staging"); got == nil || *got != v1.ID {
		t.Fatalf("staging pointer moved: %v", got)
	}

	// Resolves: staging and beta both serve 1.0.0; production still 2.0.0.
	for channel, want := range map[string]string{"staging": "1.0.0", "beta": "1.0.0", "production": "2.0.0"} {
		if got := resolveDevice(t, e, appSlug, deviceKey, channel)["release"]; got != want {
			t.Fatalf("resolve %s: want %s, got %v", channel, want, got)
		}
	}

	// Promote the same version again into beta is an explicit conflict.
	if code, _ := promoteTo(t, e, orgSlug, appSlug, v1.ID, "beta"); code != http.StatusConflict {
		t.Fatalf("re-promote: want 409, got %d", code)
	}

	// Backward and same-environment promotes are refused.
	if code, body := promoteTo(t, e, orgSlug, appSlug, promoted.ID, "staging"); code != http.StatusConflict {
		t.Fatalf("backward promote: want 409, got %d %s", code, body)
	}
	if code, _ := promoteTo(t, e, orgSlug, appSlug, promoted.ID, "beta"); code != http.StatusConflict {
		t.Fatalf("same-env promote: want 409, got %d", code)
	}

	// beta → production: the production pointer moves, 2.0.0 is superseded.
	code, body = promoteTo(t, e, orgSlug, appSlug, promoted.ID, "production")
	if code != http.StatusCreated {
		t.Fatalf("promote beta→production: got %d %s", code, body)
	}
	var inProd promoteResponse
	if err := json.Unmarshal(body, &inProd); err != nil {
		t.Fatalf("promote response: %v", err)
	}
	if got := channelTargetOf(t, e, appSlug, "production"); got == nil || *got != inProd.ID {
		t.Fatalf("production pointer: want %s, got %v", inProd.ID, got)
	}
	var v2Status string
	e.DB.Raw(`SELECT status FROM releases WHERE id = ?`, v2.ID).Scan(&v2Status)
	if v2Status != string(domain.ReleaseSuperseded) {
		t.Fatalf("previous production target: want superseded, got %s", v2Status)
	}
	if got := resolveDevice(t, e, appSlug, deviceKey, "production")["release"]; got != "1.0.0" {
		t.Fatalf("resolve production after promote: want 1.0.0, got %v", got)
	}
}

// TestPromoteRefusals: draft sources are not servable; a missing target
// channel is a 404. Promotion is open to every org role (OD-2), so the
// final section pins that a member CAN promote inside their own org.
func TestPromoteRefusals(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "refuse")

	// Draft on staging: refused even though the order is forward.
	draft := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "9.9.9", "staging")
	if code, body := promoteTo(t, e, orgSlug, appSlug, draft.ID, "beta"); code != http.StatusConflict {
		t.Fatalf("draft promote: want 409, got %d %s", code, body)
	}
	if code, _ := e.doJSON(t, "POST", "/api/v1/releases/"+draft.ID+"/publish", ""); code != http.StatusOK {
		t.Fatal("publish draft")
	}

	// Unknown target environment channel → 404.
	promotePath := "/api/v1/orgs/" + orgSlug + "/apps/" + appSlug + "/releases/"
	if code, _ := e.doJSON(t, "POST", promotePath+draft.ID+"/promote", `{"to":"canary"}`); code != http.StatusNotFound {
		t.Fatalf("missing target channel: want 404, got %d", code)
	}

	// A release belonging to another app is 404 — the route is app-scoped,
	// so a valid id from a sibling app never promotes.
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps", `{"name":"refuse-other-app","kind":"host"}`)
	if code != http.StatusCreated {
		t.Fatalf("create sibling app: got %d %s", code, body)
	}
	otherRel := createAndFillReleaseOnChannel(t, e, orgSlug, "refuse-other-app", "1.0.0", "staging")
	if code, _ := e.doJSON(t, "POST", promotePath+otherRel.ID+"/promote", `{"to":"beta"}`); code != http.StatusNotFound {
		t.Fatalf("cross-app release promote: want 404, got %d", code)
	}

	// 201: open permissions — a member may promote a published release.
	code, body = e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/invitations",
		`{"email":"`+uniqEmail("member")+`","role":"member"}`)
	if code != http.StatusCreated {
		t.Fatalf("invite member: got %d %s", code, body)
	}
	invToken := extractInvitationToken(t, e.Mail.String())
	member := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, member, uniqEmail("member"))
	if code, body := member.doJSON(t, "POST", "/api/v1/invitations/accept", `{"token":"`+invToken+`"}`); code != http.StatusOK {
		t.Fatalf("accept invitation: got %d %s", code, body)
	}
	code, _ = member.doJSON(t, "POST", promotePath+draft.ID+"/promote", `{"to":"beta"}`)
	if code != http.StatusCreated {
		t.Fatalf("member promote: want 201, got %d", code)
	}
}

// TestEnvironmentChannelsProvisionedAndReserved: app creation auto-provisions
// the three environment channels; the names cannot be created manually.
func TestEnvironmentChannelsProvisionedAndReserved(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "envs")

	channels := []domain.Channel{}
	e.DB.Where("app_id = (SELECT id FROM apps WHERE slug = ?)", appSlug).Find(&channels)
	names := map[string]bool{}
	for _, ch := range channels {
		names[ch.Name] = true
	}
	for _, env := range []string{"staging", "beta", "production"} {
		if !names[env] {
			t.Errorf("app creation did not provision %s channel (have %v)", env, names)
		}
	}

	for _, env := range []string{"staging", "beta", "production"} {
		code, _ := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels", `{"name":"`+env+`"}`)
		if code != http.StatusConflict {
			t.Errorf("reserved channel %s: want 409, got %d", env, code)
		}
	}
	// Custom channels alongside the environments still work.
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels", `{"name":"canary"}`)
	if code != http.StatusCreated {
		t.Fatalf("custom channel: got %d %s", code, body)
	}
}

// TestReleaseVersionAcrossEnvironments: the same version may exist once per
// environment — the widened unique constraint — which is what makes promote
// and upload-to-multiple-environments possible without version renaming.
func TestReleaseVersionAcrossEnvironments(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "xenv")

	prod := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	staging := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "1.0.0", "staging")
	if prod.ID == staging.ID {
		t.Fatal("same version on two environments must be two distinct releases")
	}
}
