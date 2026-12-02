/**
 * Release show/diff/delete and the --env filter (C2, C3, C6, env filter).
 * diffArtifacts is pure and pinned by table-driven cases.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  diffArtifacts,
  filterByEnv,
  runReleaseDelete,
  runReleaseDiff,
  runReleaseList,
  runReleaseShow,
} from '../src/releases.js';
import { fakeClient, makeArtifact, makeRelease } from './helpers.js';

const out = () => {};
const printOpts = { json: false, out };

describe('filterByEnv', () => {
  const releases = [
    makeRelease('rel-staging', '1.0.0', 'published', 'staging'),
    makeRelease('rel-prod', '1.0.0', 'published', 'production'),
  ];

  it('filters to one environment channel', () => {
    expect(filterByEnv(releases, 'staging').map((r) => r.id)).toEqual(['rel-staging']);
    expect(filterByEnv(releases, 'production').map((r) => r.id)).toEqual(['rel-prod']);
  });

  it('returns everything when no env is given', () => {
    expect(filterByEnv(releases, undefined)).toHaveLength(2);
  });
});

describe('runReleaseShow', () => {
  it('renders the release header and artifact table', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async (id: string) => ({
        release: makeRelease(id, '1.0.0', 'published'),
        artifacts: [makeArtifact('apps/checkout/1.0.0/main.container', 'abc123', 1024)],
      })),
    });
    const lines: string[] = [];
    await runReleaseShow(client, 'rel-1', { json: false, out: (t) => lines.push(t) });
    const text = lines.join('\n');
    expect(text).toContain('rel-1');
    expect(text).toContain('main.container');
    expect(text).toContain('abc123');
    expect(text).toContain('1024');
  });

  it('--json prints the raw release + artifacts', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runReleaseShow(client, 'rel-1', { json: true, out: (t) => lines.push(t) });
    const parsed = JSON.parse(lines.join('')) as { release: { id: string }; artifacts: unknown[] };
    expect(parsed.release.id).toBe('rel-1');
    expect(parsed.artifacts).toEqual([]);
  });
});

describe('diffArtifacts (pure)', () => {
  const before = [
    makeArtifact('a/main.container', 'sha-old', 100),
    makeArtifact('a/shared.chunk', 'sha-same', 50),
    makeArtifact('a/gone.chunk', 'sha-gone', 10),
  ];
  const after = [
    makeArtifact('a/main.container', 'sha-new', 180),
    makeArtifact('a/shared.chunk', 'sha-same', 50),
    makeArtifact('a/new.chunk', 'sha-add', 20),
  ];

  it('classifies added/removed/changed/unchanged with size delta', () => {
    const diff = diffArtifacts(before, after);
    expect(diff.added).toEqual([{ filename: 'a/new.chunk', sha256: 'sha-add', size: 20 }]);
    expect(diff.removed).toEqual([{ filename: 'a/gone.chunk', sha256: 'sha-gone', size: 10 }]);
    expect(diff.changed).toEqual([
      { filename: 'a/main.container', from: 'sha-old', to: 'sha-new', deltaBytes: 80 },
    ]);
    expect(diff.unchanged).toEqual(['a/shared.chunk']);
  });

  it('reports nothing for identical sets', () => {
    const diff = diffArtifacts(before, [...before]);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.changed).toEqual([]);
    expect(diff.unchanged).toHaveLength(3);
  });
});

describe('runReleaseDiff', () => {
  it('fetches both releases and renders the diff', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async (id: string) => ({
        release: makeRelease(id, '1.0.0', 'published'),
        artifacts:
          id === 'rel-A'
            ? [makeArtifact('a/main.container', 'sha-old', 100)]
            : [makeArtifact('a/main.container', 'sha-new', 180)],
      })),
    });
    const lines: string[] = [];
    await runReleaseDiff(client, 'rel-A', 'rel-B', { json: false, out: (t) => lines.push(t) });
    const text = lines.join('\n');
    expect(text).toContain('rel-A');
    expect(text).toContain('rel-B');
    expect(text).toContain('main.container');
    expect(text).toContain('+80');
    expect(client.getRelease as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(2);
  });

  it('--json prints the structured diff', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runReleaseDiff(client, 'rel-A', 'rel-B', { json: true, out: (t) => lines.push(t) });
    const parsed = JSON.parse(lines.join('')) as { from: string; to: string };
    expect(parsed).toMatchObject({ from: 'rel-A', to: 'rel-B' });
  });
});

describe('runReleaseDelete', () => {
  it('deletes only after confirmation', async () => {
    const client = fakeClient();
    const confirmed: string[] = [];
    const result = await runReleaseDelete(
      client,
      'rel-1',
      { confirm: async (id) => { confirmed.push(id); return true; } },
      printOpts,
    );
    expect(result.deleted).toBe(true);
    expect(confirmed).toEqual(['rel-1']);
    expect(client.deleteRelease as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('rel-1');
  });

  it('never calls the API when the user declines', async () => {
    const client = fakeClient();
    const result = await runReleaseDelete(client, 'rel-1', { confirm: async () => false }, printOpts);
    expect(result.deleted).toBe(false);
    expect(client.deleteRelease as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });
});

describe('runReleaseList --env', () => {
  it('passes the env filter through to the renderer', async () => {
    const client = fakeClient({
      listReleases: vi.fn(async () => [
        makeRelease('rel-staging', '1.0.0', 'published', 'staging'),
        makeRelease('rel-prod', '1.0.0', 'published', 'production'),
      ]),
    });
    const lines: string[] = [];
    await runReleaseList(client, 'acme', 'checkout', {
      json: false,
      out: (t) => lines.push(t),
      page: 0,
      org: 'acme',
      env: 'staging',
    });
    const text = lines.join('\n');
    expect(text).toContain('1.0.0');
    expect(text).toContain('staging');
    expect(text).not.toContain('production');
  });
});
