import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { OrgMembership, User } from '../api/types';

interface AuthState {
  user: User | null;
  memberships: OrgMembership[];
  activeOrgSlug: string | null;
  setSession: (user: User, memberships: OrgMembership[]) => void;
  setActiveOrg: (slug: string) => void;
  clear: () => void;
}

// Cross-page session state only — all server data lives in React Query.
// The active org slug persists so the switcher remembers the last selection.
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      memberships: [],
      activeOrgSlug: null,
      setSession: (user, memberships) => set({ user, memberships }),
      setActiveOrg: (activeOrgSlug) => set({ activeOrgSlug }),
      clear: () => set({ user: null, memberships: [], activeOrgSlug: null }),
    }),
    {
      name: 'flota-session',
      partialize: (state) => ({ user: state.user, memberships: state.memberships, activeOrgSlug: state.activeOrgSlug }),
    },
  ),
);
