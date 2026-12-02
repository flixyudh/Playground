package api

import (
	"database/sql"
	"os"
	"testing"

	migrate "github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/postgres"
	_ "github.com/golang-migrate/migrate/v4/source/file"
)

// migrationEnv owns the raw database/sql handle a migration test drives: it
// bypasses testEnvFor, which always migrates to the latest version.
type migrationEnv struct {
	t   *testing.T
	dsn string
	db  *sql.DB
}

func newMigrationEnv(t *testing.T) *migrationEnv {
	t.Helper()
	dsn := os.Getenv("FLOTA_TEST_DATABASE_URL")
	if dsn == "" {
		dsn = testDSNDefault
	}
	if !dbReachable(t, dsn) {
		t.Skipf("test database unreachable at %s", dsn)
	}
	resetSchema(t, dsn)
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return &migrationEnv{t: t, dsn: dsn, db: db}
}

func (m *migrationEnv) migrateTo(version uint) {
	m.t.Helper()
	mg, err := migrate.New("file://../../migrations", m.dsn)
	if err != nil {
		m.t.Fatalf("migrate init: %v", err)
	}
	defer mg.Close()
	if err := mg.Migrate(version); err != nil && err != migrate.ErrNoChange {
		m.t.Fatalf("migrate to %d: %v", version, err)
	}
}

func (m *migrationEnv) exec(q string, args ...any) {
	m.t.Helper()
	if _, err := m.db.Exec(q, args...); err != nil {
		m.t.Fatalf("seed %q: %v", q, err)
	}
}

func (m *migrationEnv) scalar(t *testing.T, q string) string {
	t.Helper()
	var v sql.NullString
	if err := m.db.QueryRow(q).Scan(&v); err != nil {
		t.Fatalf("query %q: %v", q, err)
	}
	return v.String
}

// seedPreMigrationApp inserts an app at the 000001 schema level with a live
// production pointer and an unrelated custom channel — exactly the state the
// migration rule promises not to disturb.
func (m *migrationEnv) seedPreMigrationApp() (orgID, appID, releaseID string) {
	t := m.t
	m.exec(`INSERT INTO organizations (id, name, slug) VALUES (gen_random_uuid(), 'Mig Org', 'mig-org')`)
	orgID = m.scalar(t, `SELECT id::text FROM organizations WHERE slug = 'mig-org'`)
	m.exec(`INSERT INTO apps (id, org_id, name, slug, kind) VALUES (gen_random_uuid(), $1, 'Mig App', 'mig-app', 'host')`, orgID)
	appID = m.scalar(t, `SELECT id::text FROM apps WHERE slug = 'mig-app'`)
	m.exec(`INSERT INTO releases (id, app_id, version, platform, runtime, status, release_channel, mf_manifest_key, published_at)
		VALUES (gen_random_uuid(), $1, '1.0.0', 'ios', 'hermes', 'published', 'production', 'mf-manifest.json', now())`, appID)
	releaseID = m.scalar(t, `SELECT id::text FROM releases WHERE app_id = '`+appID+`' AND version = '1.0.0'`)
	m.exec(`INSERT INTO channels (id, app_id, name, target_release_id) VALUES (gen_random_uuid(), $1, 'production', $2)`, appID, releaseID)
	m.exec(`INSERT INTO channels (id, app_id, name) VALUES (gen_random_uuid(), $1, 'canary')`, appID)
	return orgID, appID, releaseID
}

// TestMigrationBackfillsEnvironmentChannels proves migration 000002: every
// pre-migration app comes out with staging/beta/production channels, the
// existing production pointer and custom channel untouched, and no release
// state changed. Down removes only the additions.
func TestMigrationBackfillsEnvironmentChannels(t *testing.T) {
	env := newMigrationEnv(t)

	env.migrateTo(1)
	_, appID, releaseID := env.seedPreMigrationApp()

	env.migrateTo(2)

	// All three environment channels exist alongside the custom one.
	names := map[string]bool{}
	rows, err := env.db.Query(`SELECT name FROM channels WHERE app_id = $1`, appID)
	if err != nil {
		t.Fatalf("channels: %v", err)
	}
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatalf("scan: %v", err)
		}
		names[n] = true
	}
	rows.Close()
	for _, want := range []string{"staging", "beta", "production", "canary"} {
		if !names[want] {
			t.Errorf("after migration, channel %q missing (have %v)", want, names)
		}
	}

	// The existing production pointer survived untouched.
	if got := env.scalar(t, `SELECT target_release_id::text FROM channels WHERE app_id = '`+appID+`' AND name = 'production'`); got != releaseID {
		t.Errorf("production pointer changed: want %s, got %s", releaseID, got)
	}

	// The release row itself is unchanged.
	if got := env.scalar(t, `SELECT status FROM releases WHERE id = '`+releaseID+`'`); got != "published" {
		t.Errorf("release status changed: %s", got)
	}
	if got := env.scalar(t, `SELECT COALESCE(promoted_from_release_id::text, '') FROM releases WHERE id = '`+releaseID+`'`); got != "" {
		t.Errorf("existing release gained provenance: %s", got)
	}

	// Down removes only the additions: the unused backfilled env channels go,
	// the production channel (with its pointer), the custom channel, and the
	// release all survive.
	env.migrateTo(1)
	names = map[string]bool{}
	rows, err = env.db.Query(`SELECT name FROM channels WHERE app_id = $1`, appID)
	if err != nil {
		t.Fatalf("channels after down: %v", err)
	}
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			t.Fatalf("scan: %v", err)
		}
		names[n] = true
	}
	rows.Close()
	for _, gone := range []string{"staging", "beta"} {
		if names[gone] {
			t.Errorf("down-migration left backfilled channel %q", gone)
		}
	}
	for _, kept := range []string{"production", "canary"} {
		if !names[kept] {
			t.Errorf("down-migration removed pre-existing channel %q", kept)
		}
	}
	if got := env.scalar(t, `SELECT target_release_id::text FROM channels WHERE app_id = '`+appID+`' AND name = 'production'`); got != releaseID {
		t.Errorf("down-migration changed the production pointer: %s", got)
	}
}
