package domain

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func publishedRelease(version string, at time.Time) *Release {
	return &Release{
		Version: version, Platform: PlatformIOS, Runtime: RuntimeHermes,
		Status: ReleasePublished, PublishedAt: &at,
	}
}

// TestDecideResolve pins the channel-pointer selection rule.
func TestDecideResolve(t *testing.T) {
	rel := publishedRelease("1.0.0", time.Now())

	// Published target on the requested platform/runtime serves.
	d := DecideResolve(rel, ResolveRequest{Platform: PlatformIOS, Runtime: RuntimeHermes}, "5.4.0", false)
	if d.Release != rel || d.NotFound || d.Constraint != "" {
		t.Fatalf("happy path: %+v", d)
	}

	// No target or unpublished target → NotFound (resolve_miss).
	if !DecideResolve(nil, ResolveRequest{}, "", false).NotFound {
		t.Error("nil target must be NotFound")
	}
	draft := *rel
	draft.Status = ReleaseDraft
	if !DecideResolve(&draft, ResolveRequest{}, "", false).NotFound {
		t.Error("draft target must be NotFound")
	}
	rolled := *rel
	rolled.Status = ReleaseRolledBack
	if !DecideResolve(&rolled, ResolveRequest{}, "", false).NotFound {
		t.Error("rolled-back target must be NotFound")
	}

	// Superseded IS servable: it is the channel target after a rollback.
	superseded := *rel
	superseded.Status = ReleaseSuperseded
	d = DecideResolve(&superseded, ResolveRequest{Platform: PlatformIOS, Runtime: RuntimeHermes}, "5.4.0", false)
	if d.Release == nil || d.NotFound || d.Constraint != "" {
		t.Error("superseded channel target must serve")
	}

	// Constraint mismatches name what failed.
	d = DecideResolve(rel, ResolveRequest{Platform: PlatformAndroid}, "", false)
	if d.Constraint == "" {
		t.Error("platform mismatch must set Constraint")
	}
	d = DecideResolve(rel, ResolveRequest{Runtime: RuntimeJSC}, "", false)
	if d.Constraint == "" {
		t.Error("runtime mismatch must set Constraint")
	}
	d = DecideResolve(rel, ResolveRequest{HostVersion: "5.0.0"}, "5.4.0", true)
	if d.Constraint == "" {
		t.Error("host too old must set Constraint")
	}
}

// TestPriorRelease: rollback target is the most recent OTHER published
// release; the current one never qualifies.
func TestPriorRelease(t *testing.T) {
	now := time.Now()
	current := publishedRelease("2.0.0", now)
	current.ID = uuid.Must(uuid.Parse("11111111-1111-7111-8111-111111111111"))
	older := publishedRelease("1.0.0", now.Add(-time.Hour))
	older.ID = uuid.Must(uuid.Parse("22222222-2222-7222-8222-222222222222"))
	draft := publishedRelease("3.0.0", now.Add(time.Hour))
	draft.Status = ReleaseDraft

	prior := PriorRelease(current, []Release{*current, *older, *draft})
	if prior == nil || prior.Version != "1.0.0" {
		t.Fatalf("prior must be 1.0.0, got %+v", prior)
	}

	// No other published release → nil (rollback 409s).
	if PriorRelease(current, []Release{*current}) != nil {
		t.Fatal("no prior must be nil")
	}
}

// TestCanPromote pins the pure promote rule: forward-only through the fixed
// environment order, servable sources only, target channel must exist.
func TestCanPromote(t *testing.T) {
	published := Release{Version: "1.0.0", Status: ReleasePublished, ReleaseChannel: EnvStaging}
	superseded := Release{Version: "0.9.0", Status: ReleaseSuperseded, ReleaseChannel: EnvStaging}
	draft := Release{Version: "1.1.0", Status: ReleaseDraft, ReleaseChannel: EnvStaging}
	rolledBack := Release{Version: "0.8.0", Status: ReleaseRolledBack, ReleaseChannel: EnvStaging}
	beta := Release{Version: "1.0.0", Status: ReleasePublished, ReleaseChannel: EnvBeta}
	custom := Release{Version: "1.0.0", Status: ReleasePublished, ReleaseChannel: "canary"}

	// Legal promotes.
	for _, tc := range []struct {
		rel  Release
		to   string
		note string
	}{
		{published, EnvBeta, "staging→beta"},
		{published, EnvProduction, "staging→production"},
		{beta, EnvProduction, "beta→production"},
		{superseded, EnvProduction, "superseded source is servable"},
	} {
		if err := CanPromote(&tc.rel, tc.to, true); err != nil {
			t.Errorf("%s: unexpected error %v", tc.note, err)
		}
	}

	// Refusals.
	if err := CanPromote(&beta, EnvBeta, true); err == nil {
		t.Error("same-environment promote must be refused")
	}
	if err := CanPromote(&beta, EnvStaging, true); err == nil {
		t.Error("backward promote must be refused")
	}
	if err := CanPromote(&draft, EnvBeta, true); err == nil {
		t.Error("draft source must be refused")
	}
	if err := CanPromote(&rolledBack, EnvBeta, true); err == nil {
		t.Error("rolled-back source must be refused")
	}
	if err := CanPromote(&published, EnvBeta, false); err == nil {
		t.Error("missing target channel must be refused")
	}
	if err := CanPromote(&custom, EnvBeta, true); err == nil {
		t.Error("non-environment source channel must be refused")
	}
	if err := CanPromote(&published, "canary", true); err == nil {
		t.Error("non-environment target must be refused")
	}
	if err := CanPromote(nil, EnvBeta, true); err == nil {
		t.Error("nil release must be refused")
	}
}

// TestMissingEnvChannels: only environments the app does not have yet.
func TestMissingEnvChannels(t *testing.T) {
	if got := MissingEnvChannels(nil); len(got) != 3 {
		t.Errorf("fresh app: want all three, got %v", got)
	}
	got := MissingEnvChannels([]string{EnvStaging, "canary", EnvProduction})
	if len(got) != 1 || got[0] != EnvBeta {
		t.Errorf("want [beta], got %v", got)
	}
	if got := MissingEnvChannels([]string{EnvStaging, EnvBeta, EnvProduction}); len(got) != 0 {
		t.Errorf("want none missing, got %v", got)
	}
}
