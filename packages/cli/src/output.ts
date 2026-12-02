/**
 * Terminal presentation: paged tables, JSON output, progress rendering.
 * Pure helpers are unit-tested; renderers write to a injectable sink.
 */

import type { App, Channel, Organization, Release } from '@flota/sdk';

export type Output = {
  line(text?: string): void;
  /** Render an array of rows as an aligned, paged table. */
  table(headers: string[], rows: string[][], page: number): void;
};

const PAGE_SIZE = 20;

export function nextPage(items: string[][], page: number): { slice: string[][]; total: number } {
  const start = page * PAGE_SIZE;
  return { slice: items.slice(start, start + PAGE_SIZE), total: items.length };
}

/** Pure: pad cells so every column aligns. */
export function padTable(headers: string[], rows: string[][]): string {
  const all = [headers, ...rows];
  const widths = headers.map((_, col) => Math.max(...all.map((row) => (row[col] ?? '').length)));
  const line = (cells: string[]) =>
    cells.map((cell, i) => (cell ?? '').padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [line(headers), ...rows.map(line)].join('\n');
}

export interface PrintOptions {
  json: boolean;
  out?: (text: string) => void;
}

export function printJson(data: unknown, opts: PrintOptions): void {
  const sink = opts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
  sink(JSON.stringify(data, null, 2));
}

export function printTable(
  headers: string[],
  rows: string[][],
  page: number,
  opts: PrintOptions,
): void {
  const sink = opts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
  const { slice, total } = nextPage(rows, page);
  sink(padTable(headers, slice));
  if (total > slice.length) {
    const shown = Math.min((page + 1) * PAGE_SIZE, total);
    sink(`\nshowing ${shown}/${total} — use --page for more`);
  }
}

// --- row mappers (pure, shared by table and --json output) ---

export function orgRows(orgs: Organization[]): string[][] {
  return orgs.map((o) => [o.slug, o.name]);
}

export function appRows(apps: App[]): string[][] {
  return apps.map((a) => [a.slug, a.name, a.kind, a.bundle_id]);
}

export function releaseRows(releases: Release[]): string[][] {
  return releases.map((r) => [r.version, r.platform, r.runtime, r.status, r.release_channel]);
}

export function channelRows(channels: Channel[]): string[][] {
  return channels.map((c) => [c.name, c.target_release_id ?? '—']);
}
