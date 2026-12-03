import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Token contract for the Stitch design migration: the dark theme must carry
// the approved design hexes exactly, light and dark must declare the same
// variable set (warning famously regressed when it only existed under
// .dark), and the chart series must follow the design's three-color palette.
// Parsed from styles.css source so a value edit that breaks the contract
// fails here, not in a browser.

const css = readFileSync('src/styles.css', 'utf8');

function block(name: ':root' | '.dark'): Record<string, string> {
  const start = css.indexOf(`${name} {`);
  if (start === -1) throw new Error(`block ${name} not found`);
  const end = css.indexOf('}', start);
  const body = css.slice(start, end);
  const vars: Record<string, string> = {};
  for (const match of body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) {
    const key = match[1];
    const value = match[2];
    if (key !== undefined && value !== undefined) vars[key] = value.trim();
  }
  return vars;
}

// Variable lookup that fails loudly when a token is missing — reads better
// than undefined-splashing through the assertions below.
function v(theme: Record<string, string>, name: string): string {
  const value = theme[name];
  if (value === undefined) throw new Error(`missing token ${name}`);
  return value;
}

const light = block(':root');
const dark = block('.dark');

// WCAG 2.1 contrast ratio for two hex colors — spot-checks the re-derived
// light theme and the on-fill ink token.
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

describe('design tokens', () => {
  it('renders the dark theme with the Stitch design hexes exactly', () => {
    expect(v(dark, '--flota-accent')).toBe('#03a751');
    expect(v(dark, '--flota-page')).toBe('#101112');
    expect(v(dark, '--flota-surface')).toBe('#1c1d1e');
    expect(v(dark, '--flota-surface-2')).toBe('#252628');
    expect(v(dark, '--flota-edge')).toBe('#313336');
    expect(v(dark, '--flota-ink')).toBe('#f5f6f8');
    expect(v(dark, '--flota-ink-2')).toBe('#a9abaf');
    expect(v(dark, '--flota-success')).toBe('#60cb7c');
    expect(v(dark, '--flota-warning')).toBe('#f5b34c');
    expect(v(dark, '--flota-danger')).toBe('#f86f69');
    expect(v(dark, '--flota-accent-soft')).toBe('#163920');
    expect(v(dark, '--flota-accent-contrast')).toBe('#2a2a2a');
    expect(v(dark, '--flota-secondary')).toBe('#a3a0f4');
    expect(v(dark, '--flota-tertiary')).toBe('#e7a85b');
  });

  it('declares every variable in both themes', () => {
    const lightKeys = Object.keys(light).sort();
    const darkKeys = Object.keys(dark).sort();
    expect(lightKeys).toEqual(darkKeys);
  });

  it('gives warning a light-theme value (it previously only existed under .dark)', () => {
    expect(v(light, '--flota-warning')).toBeDefined();
  });

  it('remaps the chart palette to primary/secondary/danger', () => {
    for (const theme of [light, dark]) {
      expect(v(theme, '--chart-1')).toBe(v(theme, '--flota-accent'));
      expect(v(theme, '--chart-2')).toBe(v(theme, '--flota-secondary'));
      expect(v(theme, '--chart-3')).toBe(v(theme, '--flota-danger'));
    }
  });

  it('collapses status pills to the positive and neutral flavor pairs', () => {
    for (const theme of [light, dark]) {
      // Positive flavor: same pair for published, owner, host.
      expect(v(theme, '--flota-badge-published')).toBe(v(theme, '--flota-badge-owner'));
      expect(v(theme, '--flota-badge-owner')).toBe(v(theme, '--flota-badge-host'));
      // Neutral flavor: same fill for draft, superseded, member.
      expect(v(theme, '--flota-badge-draft')).toBe(v(theme, '--flota-badge-superseded'));
      expect(v(theme, '--flota-badge-superseded')).toBe(v(theme, '--flota-badge-member'));
    }
  });

  it('keeps the on-fill ink readable on accent fills in both themes', () => {
    for (const theme of [light, dark]) {
      const contrastRatio = contrast(v(theme, '--flota-accent-contrast'), v(theme, '--flota-accent'));
      expect(contrastRatio).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('passes light-theme contrast spot-checks', () => {
    expect(contrast(v(light, '--flota-ink'), v(light, '--flota-surface'))).toBeGreaterThanOrEqual(7);
    expect(contrast(v(light, '--flota-ink-2'), v(light, '--flota-surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v(light, '--flota-success'), v(light, '--flota-surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v(light, '--flota-danger'), v(light, '--flota-surface'))).toBeGreaterThanOrEqual(3);
    expect(contrast(v(dark, '--flota-ink'), v(dark, '--flota-surface'))).toBeGreaterThanOrEqual(7);
    expect(contrast(v(dark, '--flota-ink-2'), v(dark, '--flota-page'))).toBeGreaterThanOrEqual(4.5);
  });
});
