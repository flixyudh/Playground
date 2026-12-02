/**
 * Terminal presentation: paged tables, JSON output, progress rendering.
 * Pure helpers are unit-tested; renderers write to a injectable sink.
 */

import type {
  AnalyticsAggRow,
  APIToken,
  App,
  Channel,
  Invitation,
  Member,
  Organization,
  Release,
  ReleaseArtifact,
} from '@flota/sdk';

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
  return channels.map((c) => [c.name, c.target_release_id ?? '—', String(c.rollout_percentage ?? 100)]);
}

export function artifactRows(artifacts: ReleaseArtifact[]): string[][] {
  return artifacts.map((a) => [a.s3_key, a.kind, String(a.size_bytes), a.sha256]);
}

export function tokenRows(tokens: APIToken[]): string[][] {
  return tokens.map((t) => [
    t.id,
    t.name,
    t.prefix,
    t.revoked_at ? 'revoked' : 'active',
    t.last_used_at ?? 'never',
  ]);
}

export function memberRows(members: Member[]): string[][] {
  return members.map((m) => [m.user_id, m.email, m.name, m.role]);
}

export function invitationRows(invitations: Invitation[]): string[][] {
  return invitations.map((i) => [
    i.email,
    i.role,
    i.accepted_at ? 'accepted' : 'pending',
    i.expires_at,
  ]);
}

export function analyticsRows(rows: AnalyticsAggRow[]): string[][] {
  return rows.map((r) => [r.bucket, r.group, String(r.count)]);
}
