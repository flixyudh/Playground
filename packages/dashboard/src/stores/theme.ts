import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ThemePreference = 'light' | 'dark' | 'system';

// The single source of truth for whether the document is painted dark —
// pure so tests can assert against it without touching the DOM.
export function isDarkActive(pref: ThemePreference, systemDark: boolean): boolean {
  return pref === 'dark' || (pref === 'system' && systemDark);
}

interface ThemeState {
  pref: ThemePreference;
  setPref: (pref: ThemePreference) => void;
}

// Persisted at root — the theme belongs to the browser profile, not a route.
// initTheme() wires DOM side effects (class toggle + matchMedia following)
// once at startup; the store itself stays a plain preference holder.
export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      pref: 'system',
      setPref: (pref) => {
        set({ pref });
        applyTheme(pref);
      },
    }),
    { name: 'flota-theme' },
  ),
);

// Store writes are the effect's only entry point, so the media listener is
// registered exactly once when the store initializes.
export function initTheme(): void {
  applyTheme(useThemeStore.getState().pref);
  if (typeof window.matchMedia !== 'function') return; // test / non-DOM env
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', () => {
    applyTheme(useThemeStore.getState().pref);
  });
}

export function applyTheme(pref: ThemePreference): void {
  if (typeof document === 'undefined') return;
  const systemDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', isDarkActive(pref, systemDark));
}
