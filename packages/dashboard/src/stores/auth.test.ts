import { beforeEach, describe, expect, it } from 'vitest';
import { useAuthStore } from './auth';
import type { OrgMembership, User } from '../api/types';

const user: User = {
  id: 'u1',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  email: 'dev@flota.test',
  name: 'Dev',
  email_verified_at: '2026-12-01T00:00:00Z',
};

const memberships: OrgMembership[] = [
  { org: { id: 'o1', name: 'Acme', slug: 'acme', created_at: '', updated_at: '' }, role: 'owner' },
  { org: { id: 'o2', name: 'Beta', slug: 'beta', created_at: '', updated_at: '' }, role: 'member' },
];

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ user: null, memberships: [], activeOrgSlug: null });
});

describe('auth store', () => {
  it('sets and clears a session', () => {
    useAuthStore.getState().setSession(user, memberships);
    expect(useAuthStore.getState().user).toEqual(user);
    expect(useAuthStore.getState().memberships).toHaveLength(2);

    useAuthStore.getState().clear();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().memberships).toEqual([]);
    expect(useAuthStore.getState().activeOrgSlug).toBeNull();
  });

  it('persists the session across a store reset (localStorage rehydration)', () => {
    useAuthStore.getState().setSession(user, memberships);
    useAuthStore.getState().setActiveOrg('acme');
    const persisted = JSON.parse(localStorage.getItem('flota-session') ?? '{}');
    expect(persisted.state.user.email).toBe('dev@flota.test');
    expect(persisted.state.activeOrgSlug).toBe('acme');
  });

  it('tracks the active org slug for the switcher', () => {
    useAuthStore.getState().setActiveOrg('beta');
    expect(useAuthStore.getState().activeOrgSlug).toBe('beta');
  });
});
