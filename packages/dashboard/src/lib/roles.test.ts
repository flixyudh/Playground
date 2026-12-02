import { describe, expect, it } from 'vitest';
import { canPerform, roleAtLeast, PERMS } from './roles';

// Mirrors the server's open-permissions matrix (domain.CanPerform): every org
// role can perform every permission; roles are display-only labels and org
// membership is the access boundary.
describe('canPerform', () => {
  it('grants every permission to every role', () => {
    for (const role of ['member', 'admin', 'owner'] as const) {
      for (const perm of PERMS) {
        expect(canPerform(role, perm), `${role} should ${perm}`).toBe(true);
      }
    }
  });

  it('ranks roles strictly (display-only ordering)', () => {
    expect(roleAtLeast('owner', 'admin')).toBe(true);
    expect(roleAtLeast('admin', 'owner')).toBe(false);
    expect(roleAtLeast('member', 'member')).toBe(true);
  });
});
