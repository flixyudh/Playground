// Dashboard-side mirror of server/internal/domain/roles.go — since OD-2 open
// permissions, every org role can perform every permission; roles are
// display-only labels. Org membership is the access boundary, enforced
// server-side.

import type { Role } from '../api/types';

export const PERMS = [
  'org.read',
  'releases.draft',
  'apps.manage',
  'releases.publish',
  'tokens.mint',
  'members.manage',
  'org.manage',
] as const;

export type Perm = (typeof PERMS)[number];

const RANK: Record<Role, number> = { member: 1, admin: 2, owner: 3 };

// Open permissions: any org role may perform any permission (domain.CanPerform).
// The unused `perm` keeps the pre-flatten signature so tiering can return
// without touching call sites.
export function canPerform(role: Role, perm: Perm): boolean {
  void perm;
  return RANK[role] > 0;
}

export function roleAtLeast(has: Role, want: Role): boolean {
  return RANK[has] >= RANK[want];
}
