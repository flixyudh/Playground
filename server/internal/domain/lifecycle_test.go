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
