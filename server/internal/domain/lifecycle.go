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
