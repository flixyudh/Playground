import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, initTheme, isDarkActive, useThemeStore } from './theme';

// The test.setup.ts mock exposes a live controller for the system preference.
interface MediaController {
  setSystemDark: (dark: boolean) => void;
}

const systemDark = (dark: boolean) => (window as unknown as { __mediaController: MediaController }).__mediaController.setSystemDark(dark);

describe('isDarkActive', () => {
  it('resolves the three preferences against the system state', () => {
    expect(isDarkActive('dark', false)).toBe(true);
    expect(isDarkActive('light', true)).toBe(false);
    expect(isDarkActive('system', true)).toBe(true);
    expect(isDarkActive('system', false)).toBe(false);
  });
});

describe('applyTheme', () => {
  it('toggles the dark class on documentElement', () => {
    applyTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    applyTheme('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    applyTheme('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('paints dark for system when the media query matches', () => {
    systemDark(true);
    applyTheme('system');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    systemDark(false);
    applyTheme('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});

describe('useThemeStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useThemeStore.setState({ pref: 'system' });
    systemDark(false);
    document.documentElement.classList.remove('dark');
  });

  it('defaults to system', () => {
    expect(useThemeStore.getState().pref).toBe('system');
  });

  it('flips the document class on setPref', () => {
    useThemeStore.getState().setPref('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    useThemeStore.getState().setPref('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('persists the preference', () => {
    useThemeStore.getState().setPref('dark');
    expect(localStorage.getItem('flota-theme')).toContain('"pref":"dark"');
  });
});

describe('initTheme', () => {
  beforeEach(() => {
    localStorage.clear();
    useThemeStore.setState({ pref: 'system' });
    systemDark(false);
    document.documentElement.classList.remove('dark');
  });

  it('applies the current preference and follows live media changes while on system', () => {
    useThemeStore.getState().setPref('system');
    initTheme();
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    systemDark(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // An explicit light override stops following the system.
    useThemeStore.getState().setPref('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    systemDark(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('does not crash when matchMedia is unavailable', () => {
    const original = window.matchMedia;
    vi.stubGlobal('matchMedia', undefined);
    try {
      expect(() => initTheme()).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
      Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: original });
    }
  });
});
