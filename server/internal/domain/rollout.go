package domain

import (
	"crypto/sha256"
	"encoding/binary"
	"fmt"

	"github.com/google/uuid"
)

// RolloutBucket maps a (deviceID, releaseID) pair to a cohort value in
// [0, 99]. It is a pure hash: the same pair always lands in the same
// bucket (device-stable), and the sha256 spread keeps the values uniform
// across devices. The release id is mixed in so a new rollout re-splits
// the cohort instead of always excluding the same unlucky devices.
func RolloutBucket(deviceID, releaseID uuid.UUID) int {
	h := sha256.New()
	h.Write([]byte("flota-rollout:v1:"))
	h.Write(deviceID[:])
	h.Write([]byte{0}) // domain separator between the two ids
	h.Write(releaseID[:])
	return int(binary.BigEndian.Uint32(h.Sum(nil)[:4]) % 100)
}

// InRolloutCohort reports whether a device is inside the rollout cohort:
// the device serves the channel target only when its bucket is below the
// rollout percentage. Raising the percentage only ever adds devices —
// bucket < p is monotonic in p — so nobody falls out when a rollout grows.
func InRolloutCohort(deviceID, releaseID uuid.UUID, rolloutPercentage int) bool {
	return RolloutBucket(deviceID, releaseID) < rolloutPercentage
}

// DecideResolveRollout extends DecideResolve with staged-rollout cohorting:
//
//   - at 100% (the default) it is exactly DecideResolve — existing behavior
//     and tests are untouched;
//   - below 100%, only devices in the cohort resolve the channel target;
//   - everyone else falls back to the channel's previous servable release
//     (fallback), NOT a 404 — the device contract stays compatible because
//     out-of-cohort devices see a normal resolve of the previous release;
//   - a device without an id (no deviceId param) is out of every partial
//     cohort: it cannot be bucketed stably, so it keeps the old release.
//
// The fallback is the channel's previous servable release; when there is
// none (first release on the channel), out-of-cohort devices get NotFound
// (resolve_miss) — there is nothing older to serve.
func DecideResolveRollout(target, fallback *Release, rolloutPercentage int, deviceID *uuid.UUID, req ResolveRequest, minHostVersion string, hostTooOld bool) ResolveDecision {
	if rolloutPercentage >= 100 || target == nil {
		return DecideResolve(target, req, minHostVersion, hostTooOld)
	}
	if deviceID != nil && InRolloutCohort(*deviceID, target.ID, rolloutPercentage) {
		return DecideResolve(target, req, minHostVersion, hostTooOld)
	}
	// Out of the cohort (or no id to bucket): the previous servable
	// release, or a miss when the channel has no earlier release to serve.
	return DecideResolve(fallback, req, minHostVersion, hostTooOld)
}

// ClampRolloutPercentage validates a requested rollout percentage: it must
// be an integer in [0, 100]. The API layer applies this before persisting;
// the CHECK constraint in migration 000003 is the storage backstop.
func ClampRolloutPercentage(p int) (int, error) {
	if p < 0 || p > 100 {
		return 0, fmt.Errorf("rollout_percentage must be between 0 and 100, got %d", p)
	}
	return p, nil
}
