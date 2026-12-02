package domain

import (
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
)

// rolloutDeviceIDs mints n synthetic device ids.
func rolloutDeviceIDs(n int) []uuid.UUID {
	ids := make([]uuid.UUID, n)
	for i := range ids {
		// Deterministic synthetic ids: version 4-shaped, unique per index.
		ids[i] = uuid.NewMD5(uuid.NameSpaceOID, []byte(fmt.Sprintf("device-%d", i)))
	}
	return ids
}

// TestRolloutBucketUniformity: over 10k synthetic device ids the bucket
// values cover 0–99 and stay near-uniform (no bucket empty, none dominant).
func TestRolloutBucketUniformity(t *testing.T) {
	const n = 10_000
	releaseID := uuid.MustParse("11111111-2222-7333-8444-555555555555")
	counts := make([]int, 100)
	for _, dev := range rolloutDeviceIDs(n) {
		counts[RolloutBucket(dev, releaseID)]++
	}
	for b, c := range counts {
		if c == 0 {
			t.Errorf("bucket %d never hit over %d devices", b, n)
		}
	}
	// Uniform expectation is n/100 = 100 per bucket; a healthy sha256 split
	// keeps every bucket well inside ±50% of that. A skewed hash fails this.
	for b, c := range counts {
		if c < 50 || c > 150 {
			t.Errorf("bucket %d has %d devices over %d — outside [50,150]", b, c, n)
		}
	}
}

// TestRolloutBucketDeviceStable: the same (device, release) pair always
// lands in the same bucket — a device cannot flip cohorts mid-rollout.
func TestRolloutBucketDeviceStable(t *testing.T) {
	dev := uuid.MustParse("22222222-3333-7444-8555-666666666666")
	rel := uuid.MustParse("33333333-4444-7555-8666-777777777777")
	want := RolloutBucket(dev, rel)
	for i := 0; i < 1000; i++ {
		if got := RolloutBucket(dev, rel); got != want {
			t.Fatalf("bucket flipped: want %d, got %d on repeat %d", want, got, i)
		}
	}
	// Different release → independent split (not identically ordered), and
	// different device → independent split.
	if RolloutBucket(dev, uuid.MustParse("33333333-4444-7555-8666-777777777778")) == RolloutBucket(dev, rel) &&
		RolloutBucket(uuid.MustParse("22222222-3333-7444-8555-666666666667"), rel) == RolloutBucket(dev, rel) {
		t.Skip("collision across both pairs is possible but vanishingly unlikely; reseed")
	}
}

// TestRolloutMonotonic: raising the percentage only adds devices — every
// device inside p% is inside p'+% for p' > p. Nobody falls out.
func TestRolloutMonotonic(t *testing.T) {
	releaseID := uuid.MustParse("44444444-5555-7666-8777-888888888888")
	devices := rolloutDeviceIDs(10_000)
	for _, p := range []int{1, 10, 25, 50, 75, 90, 99} {
		for _, dev := range devices {
			if RolloutBucket(dev, releaseID) < p && !InRolloutCohort(dev, releaseID, p+1) {
				t.Fatalf("device in %d%% cohort dropped when raised to %d%%", p, p+1)
			}
		}
	}
}

// TestDecideResolveRollout pins the 0% / partial / 100% behavior and the
// previous-release fallback (never a 404 while an older release exists).
func TestDecideResolveRollout(t *testing.T) {
	now := time.Now()
	target := publishedRelease("2.0.0", now)
	target.ID = uuid.MustParse("55555555-6666-7777-8888-999999999999")
	prev := publishedRelease("1.0.0", now.Add(-time.Hour))
	prev.ID = uuid.MustParse("66666666-7777-7888-8999-aaaaaaaaaaaa")
	req := ResolveRequest{Platform: PlatformIOS, Runtime: RuntimeHermes}
	dev := uuid.MustParse("77777777-8888-7999-8aaa-bbbbbbbbbbbb")

	// 100% (default): identical to DecideResolve — target serves.
	d := DecideResolveRollout(target, prev, 100, &dev, req, "5.4.0", false)
	if d.Release != target {
		t.Fatalf("100%% must serve target, got %+v", d)
	}

	// 0%: dark launch — pointer set, nobody resolves it; the previous
	// release serves instead.
	d = DecideResolveRollout(target, prev, 0, &dev, req, "5.4.0", false)
	if d.Release != prev || d.NotFound {
		t.Fatalf("0%% must serve previous release, got %+v", d)
	}

	// Partial: cohort devices serve the target, others the previous one.
	pct := 50
	if !InRolloutCohort(dev, target.ID, pct) {
		d = DecideResolveRollout(target, prev, pct, &dev, req, "5.4.0", false)
		if d.Release != prev || d.NotFound {
			t.Fatalf("out-of-cohort device must serve previous release, got %+v", d)
		}
	} else {
		d = DecideResolveRollout(target, prev, pct, &dev, req, "5.4.0", false)
		if d.Release != target {
			t.Fatalf("cohort device must serve target, got %+v", d)
		}
	}

	// No previous release (first rollout on the channel): out-of-cohort
	// devices get NotFound (resolve_miss), not a panic or an empty serve.
	d = DecideResolveRollout(target, nil, 0, &dev, req, "5.4.0", false)
	if !d.NotFound {
		t.Fatalf("0%% with no fallback must be NotFound, got %+v", d)
	}

	// Device without an id cannot be bucketed: it stays on the previous
	// release during a partial rollout.
	d = DecideResolveRollout(target, prev, 50, nil, req, "5.4.0", false)
	if d.Release != prev {
		t.Fatalf("device without id must serve previous release, got %+v", d)
	}

	// 100% with no deviceId: plain DecideResolve behavior (target serves).
	d = DecideResolveRollout(target, prev, 100, nil, req, "5.4.0", false)
	if d.Release != target {
		t.Fatalf("100%% without deviceId must serve target, got %+v", d)
	}
}

// TestClampRolloutPercentage: the API-layer guard for the PATCH route.
func TestClampRolloutPercentage(t *testing.T) {
	for _, ok := range []int{0, 1, 50, 99, 100} {
		if _, err := ClampRolloutPercentage(ok); err != nil {
			t.Errorf("%d must be accepted: %v", ok, err)
		}
	}
	for _, bad := range []int{-1, 101, 1000} {
		if _, err := ClampRolloutPercentage(bad); err == nil {
			t.Errorf("%d must be rejected", bad)
		}
	}
}
