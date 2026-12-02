package domain

import "fmt"

// Role ranking for the membership matrix. Higher wins.
func RoleRank(r Role) int {
	switch r {
	case RoleOwner:
		return 3
	case RoleAdmin:
		return 2
	case RoleMember:
		return 1
	}
	return 0
}

// ValidRole reports whether r is one of the three membership roles.
func ValidRole(r Role) bool { return RoleRank(r) > 0 }

// RoleAtLeast reports whether the actor's role grants at least want.
// Members read; admins mutate apps and releases; owners manage members
// and the org itself (spec role matrix).
func RoleAtLeast(has, want Role) bool {
	return RoleRank(has) >= RoleRank(want)
}

// Permission names used by the API layer.
const (
	PermReadOrg         = "org.read"
	PermManageApps      = "apps.manage"      // create/mutate apps, channels, device keys
	PermUploadDraft     = "releases.draft"   // create drafts, upload artifacts
	PermPublishRelease  = "releases.publish" // publish, rollback, delete
	PermManageMembers   = "members.manage"   // invite, set roles, remove
	PermManageOrg       = "org.manage"       // update, delete org
	PermMintAPIToken    = "tokens.mint"      // create/revoke org API tokens
)

// CanPerform applies the spec role matrix:
//   - member: read, upload drafts
//   - admin:  + manage apps/channels, publish/rollback releases, mint API tokens
//   - owner:  + manage members and the org
func CanPerform(role Role, perm string) error {
	if !ValidRole(role) {
		return fmt.Errorf("unknown role %q", role)
	}
	var need Role
	switch perm {
	case PermReadOrg, PermUploadDraft:
		need = RoleMember
	case PermManageApps, PermPublishRelease, PermMintAPIToken:
		need = RoleAdmin
	case PermManageMembers, PermManageOrg:
		need = RoleOwner
	default:
		return fmt.Errorf("unknown permission %q", perm)
	}
	if !RoleAtLeast(role, need) {
		return fmt.Errorf("role %s lacks permission %s (requires %s)", role, perm, need)
	}
	return nil
}

// CanSetRole checks that actor may assign want to target, and that target's
// current role may be changed by actor. Admins manage admins/members; only
// owners touch owners. An admin can never remove or demote an owner.
func CanSetRole(actor, target, want Role) error {
	if !ValidRole(want) {
		return fmt.Errorf("unknown role %q", want)
	}
	if RoleRank(actor) <= RoleRank(target) && !(actor == target && actor == RoleOwner) {
		return fmt.Errorf("role %s cannot modify a %s", actor, target)
	}
	if RoleRank(want) >= RoleRank(actor) && actor != RoleOwner {
		return fmt.Errorf("role %s cannot grant %s", actor, want)
	}
	return nil
}

// CanRemoveMember: same protection as CanSetRole with want = none.
func CanRemoveMember(actor, target Role) error {
	if actor == RoleOwner {
		return nil
	}
	if RoleRank(actor) <= RoleRank(target) {
		return fmt.Errorf("role %s cannot remove a %s", actor, target)
	}
	return nil
}
