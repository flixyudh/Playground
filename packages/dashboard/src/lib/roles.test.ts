import { describe, expect, it } from 'vitest';
import { canPerform, roleAtLeast } from './roles';

// Mirrors the server role matrix (domain.CanPerform): member < admin < owner.
describe('canPerform', () => {
  it('lets members draft and read', () => {
    expect(canPerform('member', 'org.read')).toBe(true);
    expect(canPerform('member', 'releases.draft')).toBe(true);
  });

  it('denies members admin and owner actions', () => {
    expect(canPerform('member', 'releases.publish')).toBe(false);
    expect(canPerform('member', 'apps.manage')).toBe(false);
    expect(canPerform('member', 'tokens.mint')).toBe(false);
    expect(canPerform('member', 'members.manage')).toBe(false);
    expect(canPerform('member', 'org.manage')).toBe(false);
  });

  it('lets admins publish and manage apps but not members', () => {
    expect(canPerform('admin', 'releases.publish')).toBe(true);
    expect(canPerform('admin', 'apps.manage')).toBe(true);
    expect(canPerform('admin', 'tokens.mint')).toBe(true);
    expect(canPerform('admin', 'members.manage')).toBe(false);
    expect(canPerform('admin', 'org.manage')).toBe(false);
  });

  it('lets owners do everything', () => {
    for (const perm of ['org.read', 'releases.draft', 'apps.manage', 'releases.publish', 'tokens.mint', 'members.manage', 'org.manage'] as const) {
      expect(canPerform('owner', perm)).toBe(true);
    }
  });

  it('ranks roles strictly', () => {
    expect(roleAtLeast('owner', 'admin')).toBe(true);
    expect(roleAtLeast('admin', 'owner')).toBe(false);
    expect(roleAtLeast('member', 'member')).toBe(true);
  });
});
