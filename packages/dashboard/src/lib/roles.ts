// Dashboard-side mirror of server/internal/domain/roles.go — the UI hides
// actions the caller's role would not be allowed to perform server-side.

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

// Minimum role each permission needs (domain.CanPerform).
const MIN_ROLE: Record<Perm, Role> = {
  'org.read': 'member',
  'releases.draft': 'member',
  'apps.manage': 'admin',
  'releases.publish': 'admin',
  'tokens.mint': 'admin',
  'members.manage': 'owner',
  'org.manage': 'owner',
};

export function canPerform(role: Role, perm: Perm): boolean {
  return RANK[role] >= RANK[MIN_ROLE[perm]];
}

export function roleAtLeast(has: Role, want: Role): boolean {
  return RANK[has] >= RANK[want];
}
