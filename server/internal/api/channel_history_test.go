package api

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	migrate "github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/postgres"
	_ "github.com/golang-migrate/migrate/v4/source/file"

	"flota/server/internal/domain"
)

// channelEventsOf reads a channel's target events straight from the DB,
// oldest first, for asserting what each handler path recorded.
func channelEventsOf(t *testing.T, e *testEnv, appSlug, channel string) []domain.ChannelTargetEvent {
	t.Helper()
	events := []domain.ChannelTargetEvent{}
	if err := e.DB.Raw(`
		SELECT e.* FROM channel_target_events e
		WHERE e.channel_id = (SELECT c.id FROM channels c
			WHERE c.name = ? AND c.app_id = (SELECT id FROM apps WHERE slug = ?))
		ORDER BY e.created_at ASC, e.id ASC`, channel, appSlug).Scan(&events).Error; err != nil {
		t.Fatalf("channel events: %v", err)
	}
	return events
}

// eventPayload decodes an event row's jsonb payload.
func eventPayload(t *testing.T, ev domain.ChannelTargetEvent) map[string]any {
	t.Helper()
	out := map[string]any{}
	if err := json.Unmarshal(ev.Payload, &out); err != nil {
		t.Fatalf("event payload %s: %v (%s)", ev.EventType, err, ev.Payload)
	}
	return out
}

// assertKeys requires exactly the named keys on a decoded payload.
func assertKeys(t *testing.T, payload map[string]any, want []string) {
	t.Helper()
	if len(payload) != len(want) {
		t.Fatalf("payload keys: want %v, got %v", want, payload)
	}
	for _, k := range want {
		if _, ok := payload[k]; !ok {
			t.Fatalf("payload missing %q: %v", k, payload)
		}
	}
}

// TestChannelTargetEventsRecordedForEachPath drives publish (first and
// superseding), rollback, promote, and retarget, and asserts each writes one
// event row inside the same transaction as the pointer move.
func TestChannelTargetEventsRecordedForEachPath(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "hist")

	// Publish v1: first publish has no prior target.
	v1 := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v1.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish v1: got %d %s", code, body)
	}

	// Publish v2: supersedes v1.
	v2 := createAndFillRelease(t, e, orgSlug, appSlug, "2.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v2.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish v2: got %d %s", code, body)
	}

	// Rollback v2: production re-points to v1.
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v2.ID+"/rollback", ""); code != http.StatusOK {
		t.Fatalf("rollback: got %d %s", code, body)
	}

	// Promote: publish a staging release and promote it to beta.
	v3 := createAndFillReleaseOnChannel(t, e, orgSlug, appSlug, "3.0.0", "staging")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v3.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish v3: got %d %s", code, body)
	}
	code, body := promoteTo(t, e, orgSlug, appSlug, v3.ID, "beta")
	if code != http.StatusCreated {
		t.Fatalf("promote: got %d %s", code, body)
	}
	var promoted promoteResponse
	if err := json.Unmarshal(body, &promoted); err != nil {
		t.Fatalf("promote response: %v", err)
	}

	// Retarget: create a custom channel and point it at v1 (superseded is
	// still servable).
	if code, body = e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels", `{"name":"canary"}`); code != http.StatusCreated {
		t.Fatalf("create canary: got %d %s", code, body)
	}
	code, body = e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/canary",
		`{"target_release_id":"`+v1.ID+`"}`)
	if code != http.StatusOK {
		t.Fatalf("retarget canary: got %d %s", code, body)
	}

	// --- production channel: published, published, rolled_back ---
	prod := channelEventsOf(t, e, appSlug, "production")
	if len(prod) != 3 {
		t.Fatalf("production events: want 3, got %d (%+v)", len(prod), prod)
	}
	wantTypes := []domain.ChannelTargetEventType{
		domain.ChannelEventPublished, domain.ChannelEventPublished, domain.ChannelEventRolledBack,
	}
	for i, want := range wantTypes {
		if prod[i].EventType != want {
			t.Errorf("production event %d: want %s, got %s", i, want, prod[i].EventType)
		}
		if prod[i].ActorID == nil {
			t.Errorf("production event %d: actor_id must be set", i)
		}
	}
	if prod[0].ReleaseID.String() != v1.ID || prod[1].ReleaseID.String() != v2.ID {
		t.Errorf("published events must name their release: %s, %s", prod[0].ReleaseID, prod[1].ReleaseID)
	}
	// First publish: no prior target in the payload.
	p0 := eventPayload(t, prod[0])
	assertKeys(t, p0, []string{"to_release_id", "to_version"})
	if p0["to_version"] != "1.0.0" {
		t.Errorf("first publish payload: %v", p0)
	}
	// Second publish: carries the superseded prior target.
	p1 := eventPayload(t, prod[1])
	assertKeys(t, p1, []string{"from_release_id", "from_version", "to_release_id", "to_version"})
	if p1["from_release_id"] != v1.ID || p1["from_version"] != "1.0.0" || p1["to_version"] != "2.0.0" {
		t.Errorf("second publish payload: %v", p1)
	}
	// Rollback: release_id is the new target (v1); payload names what was undone.
	if prod[2].ReleaseID.String() != v1.ID {
		t.Errorf("rollback event release_id: want v1, got %s", prod[2].ReleaseID)
	}
	p2 := eventPayload(t, prod[2])
	assertKeys(t, p2, []string{"from_release_id", "from_version", "to_release_id", "to_version"})
	if p2["from_release_id"] != v2.ID || p2["from_version"] != "2.0.0" || p2["to_version"] != "1.0.0" {
		t.Errorf("rollback payload: %v", p2)
	}

	// --- staging: publish of v3 ---
	staging := channelEventsOf(t, e, appSlug, "staging")
	if len(staging) != 1 || staging[0].EventType != domain.ChannelEventPublished {
		t.Fatalf("staging events: want one published, got %+v", staging)
	}
	if staging[0].ReleaseID.String() != v3.ID {
		t.Errorf("staging event release_id: want %s, got %s", v3.ID, staging[0].ReleaseID)
	}

	// --- beta: promoted event names both source and promoted rows ---
	beta := channelEventsOf(t, e, appSlug, "beta")
	if len(beta) != 1 || beta[0].EventType != domain.ChannelEventPromoted {
		t.Fatalf("beta events: want one promoted, got %+v", beta)
	}
	if beta[0].ReleaseID.String() != promoted.ID {
		t.Errorf("promoted event release_id: want %s, got %s", promoted.ID, beta[0].ReleaseID)
	}
	pb := eventPayload(t, beta[0])
	assertKeys(t, pb, []string{"from_release_id", "from_version", "to_release_id", "to_version"})
	if pb["from_release_id"] != v3.ID || pb["from_version"] != "3.0.0" || pb["to_version"] != "3.0.0" {
		t.Errorf("promoted payload: %v", pb)
	}

	// --- canary: targeted event for the manual retarget ---
	canary := channelEventsOf(t, e, appSlug, "canary")
	if len(canary) != 1 || canary[0].EventType != domain.ChannelEventTargeted {
		t.Fatalf("canary events: want one targeted, got %+v", canary)
	}
	if canary[0].ReleaseID.String() != v1.ID {
		t.Errorf("targeted event release_id: want %s, got %s", v1.ID, canary[0].ReleaseID)
	}
	pc := eventPayload(t, canary[0])
	assertKeys(t, pc, []string{"to_release_id", "to_version"})
	if pc["to_version"] != "1.0.0" {
		t.Errorf("targeted payload: %v", pc)
	}
}

// TestChannelHistoryEndpointOrderingAndJoins walks a real lifecycle and
// asserts the endpoint returns rows newest-first with the served release
// version and actor identity joined in.
func TestChannelHistoryEndpointOrderingAndJoins(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "histry")

	v1 := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	v2 := createAndFillRelease(t, e, orgSlug, appSlug, "2.0.0")
	for _, rel := range []releaseUpload{v1, v2} {
		if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", ""); code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
	}
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v2.ID+"/rollback", ""); code != http.StatusOK {
		t.Fatalf("rollback: got %d %s", code, body)
	}

	// Empty history is a 200 array, not an error (channels predating the
	// migration have none).
	code, body := e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/beta/history", "")
	if code != http.StatusOK || string(body) != "[]" {
		t.Fatalf("empty history: got %d %s", code, body)
	}

	code, body = e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production/history", "")
	if code != http.StatusOK {
		t.Fatalf("history: got %d %s", code, body)
	}
	events := []channelEventView{}
	if err := json.Unmarshal(body, &events); err != nil {
		t.Fatalf("history response: %v (%s)", err, body)
	}
	if len(events) != 3 {
		t.Fatalf("history length: want 3, got %d (%s)", len(events), body)
	}
	// Newest first: rolled_back, then the v2 publish, then the v1 publish.
	wantOrder := []domain.ChannelTargetEventType{
		domain.ChannelEventRolledBack, domain.ChannelEventPublished, domain.ChannelEventPublished,
	}
	for i, want := range wantOrder {
		if events[i].EventType != want {
			t.Errorf("history[%d]: want %s, got %s", i, want, events[i].EventType)
		}
	}
	if events[2].ReleaseVersion != "1.0.0" || events[1].ReleaseVersion != "2.0.0" {
		t.Errorf("release_version join wrong: %s, %s", events[2].ReleaseVersion, events[1].ReleaseVersion)
	}
	if events[0].ReleaseVersion != "1.0.0" {
		t.Errorf("rollback event must join the new target's version: %s", events[0].ReleaseVersion)
	}
	// Actor summary is the owner who drove every action.
	ownerEmail := ownerEmailOf(t, e, orgSlug)
	for i, ev := range events {
		if ev.ActorID == nil || ev.ActorEmail != ownerEmail {
			t.Errorf("history[%d] actor: want %s, got %v / %q", i, ownerEmail, ev.ActorID, ev.ActorEmail)
		}
	}
}

func ownerEmailOf(t *testing.T, e *testEnv, orgSlug string) string {
	t.Helper()
	email := ""
	if err := e.DB.Raw(`SELECT u.email FROM users u
		JOIN memberships m ON m.user_id = u.id
		JOIN organizations o ON o.id = m.org_id
		WHERE o.slug = ? AND m.role = 'owner' LIMIT 1`, orgSlug).Scan(&email).Error; err != nil || email == "" {
		t.Fatalf("owner email: %v (%q)", err, email)
	}
	return email
}

// TestChannelHistoryPermissionDenied: unauthenticated callers get 401 and
// non-members 404 (org existence is never disclosed).
func TestChannelHistoryPermissionDenied(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "perm")

	// Unauthenticated: 401.
	resp := e.doWith(t, &http.Client{Timeout: 30 * time.Second}, "GET",
		"/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production/history", nil, nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated: want 401, got %d", resp.StatusCode)
	}

	// A registered user with no membership: 404, existence not disclosed.
	outsider := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, outsider, uniqEmail("outsider"))
	ocode, obody := outsider.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production/history", "")
	if ocode != http.StatusNotFound {
		t.Fatalf("non-member: want 404, got %d %s", ocode, obody)
	}

	// The owner reads it fine.
	if ocode, _ := e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production/history", ""); ocode != http.StatusOK {
		t.Fatalf("owner history read: got %d", ocode)
	}
}

// TestChannelRetargetValidation covers the retarget guardrails: a draft
// release cannot hold a pointer, an unknown release 404s, and a same-target
// PATCH writes no event.
func TestChannelRetargetValidation(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "retrgt")

	v1 := createAndFillRelease(t, e, orgSlug, appSlug, "1.0.0")
	if code, body := e.doJSON(t, "POST", "/api/v1/releases/"+v1.ID+"/publish", ""); code != http.StatusOK {
		t.Fatalf("publish: got %d %s", code, body)
	}
	draft := createAndFillRelease(t, e, orgSlug, appSlug, "9.9.9-draft")

	// Draft target: conflict — the pointer must stay servable.
	code, body := e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production",
		`{"target_release_id":"`+draft.ID+`"}`)
	if code != http.StatusConflict {
		t.Fatalf("draft retarget: want 409, got %d %s", code, body)
	}
	// Unknown release id: 404.
	code, body = e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production",
		`{"target_release_id":"`+newUUID(t)+`"}`)
	if code != http.StatusNotFound {
		t.Fatalf("unknown retarget: want 404, got %d %s", code, body)
	}
	// Empty body: 400, nothing to update.
	code, body = e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production", `{}`)
	if code != http.StatusBadRequest {
		t.Fatalf("empty patch: want 400, got %d %s", code, body)
	}
	// Same-target PATCH is a no-op: no event row.
	code, body = e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/channels/production",
		`{"target_release_id":"`+v1.ID+`"}`)
	if code != http.StatusOK {
		t.Fatalf("same-target patch: got %d %s", code, body)
	}
	if got := len(channelEventsOf(t, e, appSlug, "production")); got != 1 {
		t.Fatalf("same-target patch wrote events: want 1 (the publish), got %d", got)
	}
}

// TestMigrationChannelTargetEventsUpDownRoundTrip: 000004 comes up, refuses
// row mutation (append-only), goes down clean, and comes back up.
func TestMigrationChannelTargetEventsUpDownRoundTrip(t *testing.T) {
	env := newMigrationEnv(t)

	mg, err := migrate.New("file://../../migrations", env.dsn)
	if err != nil {
		t.Fatalf("migrate init: %v", err)
	}
	defer mg.Close()
	if err := mg.Migrate(4); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate up to 4: %v", err)
	}

	// Table exists and takes an event row.
	env.exec(`INSERT INTO organizations (id, name, slug) VALUES (gen_random_uuid(), 'Ev Org', 'ev-org')`)
	orgID := env.scalar(t, `SELECT id::text FROM organizations WHERE slug = 'ev-org'`)
	env.exec(`INSERT INTO apps (id, org_id, name, slug, kind) VALUES (gen_random_uuid(), $1, 'Ev App', 'ev-app', 'host')`, orgID)
	appID := env.scalar(t, `SELECT id::text FROM apps WHERE slug = 'ev-app'`)
	env.exec(`INSERT INTO releases (id, app_id, version, platform, runtime, status, release_channel, mf_manifest_key)
		VALUES (gen_random_uuid(), $1, '1.0.0', 'ios', 'hermes', 'published', 'production', 'mf')`, appID)
	relID := env.scalar(t, `SELECT id::text FROM releases WHERE app_id = '`+appID+`'`)
	env.exec(`INSERT INTO channels (id, app_id, name, target_release_id) VALUES (gen_random_uuid(), $1, 'production', $2)`, appID, relID)
	chID := env.scalar(t, `SELECT id::text FROM channels WHERE app_id = '`+appID+`'`)
	env.exec(`INSERT INTO channel_target_events (id, app_id, channel_id, release_id, event_type)
		VALUES (gen_random_uuid(), $1, $2, $3, 'published')`, appID, chID, relID)

	// Append-only: UPDATE is refused by the trigger.
	if _, err := env.db.Exec(`UPDATE channel_target_events SET event_type = 'targeted'`); err == nil {
		t.Fatalf("UPDATE on channel_target_events must be refused")
	}

	// Down: table, trigger, and function all go.
	if err := mg.Steps(-1); err != nil {
		t.Fatalf("migrate down: %v", err)
	}
	var exists bool
	if err := env.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'channel_target_events')`).Scan(&exists); err != nil {
		t.Fatalf("table probe: %v", err)
	}
	if exists {
		t.Fatalf("down-migration left channel_target_events behind")
	}

	// Up again: the table is back and writable.
	if err := mg.Up(); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("re-up: %v", err)
	}
	env.exec(`INSERT INTO channel_target_events (id, app_id, channel_id, release_id, event_type)
		VALUES (gen_random_uuid(), $1, $2, $3, 'published')`, appID, chID, relID)
	var count int
	if err := env.db.QueryRow(`SELECT COUNT(*) FROM channel_target_events`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("re-up insert: count=%d err=%v", count, err)
	}
}
