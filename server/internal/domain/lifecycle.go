package domain

import (
	"fmt"
	"time"
)

// ResolveDecision is the outcome of picking what a device should load.
// One of Release / NotFound / Conflict is set.
type ResolveDecision struct {
	Release    *Release
	NotFound   bool   // 404: no published release on the channel (resolve_miss)
	Constraint string // 409: the compatibility constraint that failed
}

// ResolveRequest is what the device asked for.
type ResolveRequest struct {
	Channel     string
	Platform    Platform
	Runtime     Runtime
	HostVersion string
}

// DecideResolve is the pure channel-pointer selection rule:
//   - channel pointer unset or target not servable (draft/rolled-back) → 404
//     (resolve_miss). A superseded release IS servable: it is the channel
//     target after rollback.
//   - release platform/runtime mismatch or host too old → 409 with the
//     constraint that failed, so the SDK can fall back to a cached version
//   - otherwise the target release is served
func DecideResolve(target *Release, req ResolveRequest, minHostVersion string, hostTooOld bool) ResolveDecision {
	if target == nil || (target.Status != ReleasePublished && target.Status != ReleaseSuperseded) {
		return ResolveDecision{NotFound: true}
	}
	if req.Platform != "" && target.Platform != req.Platform {
		return ResolveDecision{Constraint: fmt.Sprintf("platform: release is %s, device asked for %s", target.Platform, req.Platform)}
	}
	if req.Runtime != "" && target.Runtime != req.Runtime {
		return ResolveDecision{Constraint: fmt.Sprintf("runtime: release is %s, device asked for %s", target.Runtime, req.Runtime)}
	}
	if hostTooOld {
		return ResolveDecision{Constraint: fmt.Sprintf("min_host_version: release requires >= %s, device reported %s", minHostVersion, req.HostVersion)}
	}
	return ResolveDecision{Release: target}
}

// PublishRelease is the pure publish transition: a draft becomes published,
// the channel pointer moves to it, and whatever the channel pointed at is
// superseded. Rollback is metadata-only elsewhere — this never deletes.
type PublishOutcome struct {
	PublishAt     time.Time
	ReleaseStatus ReleaseStatus
	Previous      *Release // channel's previous target, now superseded (may be nil)
}

// CanPublish reports whether release may leave draft.
func CanPublish(r *Release) error {
	if r == nil {
		return fmt.Errorf("release not found")
	}
	if r.Status != ReleaseDraft {
		return fmt.Errorf("release %s is %s, only drafts can be published", r.Version, r.Status)
	}
	return nil
}

// Supersede marks the previous channel target superseded.
func Supersede(prev *Release, at time.Time) {
	if prev != nil && prev.Status == ReleasePublished {
		prev.Status = ReleaseSuperseded
		prev.UpdatedAt = at
	}
}

// envRank is the fixed promote order: staging → beta → production.
func envRank(env string) (int, bool) {
	for i, e := range Environments {
		if e == env {
			return i, true
		}
	}
	return 0, false
}

// CanPromote is the pure promote rule: a release may be promoted only
// forward through the fixed environment order (staging → beta → production),
// from a servable source (published or superseded — a draft or rolled-back
// release was never, or no longer is, serving), into an existing target
// environment channel. Same-environment and backward promotes are refused;
// rollback is the backward path.
func CanPromote(rel *Release, targetEnv string, targetChannelExists bool) error {
	if rel == nil {
		return fmt.Errorf("release not found")
	}
	targetIdx, ok := envRank(targetEnv)
	if !ok {
		return fmt.Errorf("unknown environment %q", targetEnv)
	}
	sourceIdx, ok := envRank(rel.ReleaseChannel)
	if !ok {
		return fmt.Errorf("release is on non-environment channel %q and cannot be promoted", rel.ReleaseChannel)
	}
	if targetIdx == sourceIdx {
		return fmt.Errorf("release is already on %s", targetEnv)
	}
	if targetIdx < sourceIdx {
		return fmt.Errorf("cannot promote backward from %s to %s; roll back instead", rel.ReleaseChannel, targetEnv)
	}
	if rel.Status != ReleasePublished && rel.Status != ReleaseSuperseded {
		return fmt.Errorf("release %s is %s; only published releases can be promoted", rel.Version, rel.Status)
	}
	if !targetChannelExists {
		return fmt.Errorf("environment channel %s does not exist", targetEnv)
	}
	return nil
}

// PriorRelease picks the release a channel falls back to on rollback: the
// most recently published release other than the current one, oldest-published
// wins as the "previous" in version order by publish time. Superseded
// releases were published and remain valid targets. Never deletes.
func PriorRelease(current *Release, candidates []Release) *Release {
	var best *Release
	for i := range candidates {
		c := candidates[i]
		if current != nil && c.ID == current.ID {
			continue
		}
		if c.Status != ReleasePublished && c.Status != ReleaseSuperseded {
			continue
		}
		if best == nil || (c.PublishedAt != nil && best.PublishedAt != nil && c.PublishedAt.After(*best.PublishedAt)) {
			best = &candidates[i]
		}
	}
	return best
}
