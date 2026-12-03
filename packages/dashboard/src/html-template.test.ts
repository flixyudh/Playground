import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The no-flash guarantee rests on the custom Rsbuild template: the inline
// init script must live in the <head> and read the same storage key and
// matchMedia query the theme store uses. Verified against the template source
// (the built dist/index.html is checked in the build step); if this test
// fails, the bundle would ship with a first-frame theme flash.
describe('html.template theme init', () => {
  // vitest runs from the package root; jsdom's import.meta.url is not a
  // file URL, so resolve against the working directory.
  const template = readFileSync('html.template', 'utf8');

  it('carries the inline init script', () => {
    expect(template).toContain("localStorage.getItem('flota-theme')");
    expect(template).toContain("matchMedia('(prefers-color-scheme: dark)')");
    expect(template).toContain("classList.toggle('dark'");
  });

  it('reads the zustand persist payload shape', () => {
    // zustand/persist wraps state as { state: { pref }, version }.
    expect(template).toContain("JSON.parse(stored).state.pref");
  });

  it('defaults to system when nothing is stored', () => {
    expect(template).toContain(": 'system'");
  });

  it('sets color-scheme inline so the pre-bundle frame never renders light chrome in dark mode', () => {
    expect(template).toContain("style.colorScheme = dark ? 'dark' : ''");
  });
});
