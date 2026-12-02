/** Upload flow orchestration: presigned PUT sequence via the SDK client. */

import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runReleaseUpload, type UploadProgress } from '../src/releases.js';
import { fakeClient } from './helpers.js';

async function fixtureFile(name: string, body: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'flota-upload-'));
  const p = join(dir, name);
  await writeFile(p, body);
  return p;
}

const noopProgress: UploadProgress = {};

describe('runReleaseUpload', () => {
  it('creates a draft, PUTs each file to its presigned URL, completes, then publishes on confirm', async () => {
    const manifest = await fixtureFile('mf-manifest.json', '{}');
    const container = await fixtureFile('main.container', 'bytes');
    const client = fakeClient();
    const publishConfirmed: string[] = [];

    const { published } = await runReleaseUpload(
      client,
      'acme',
      'checkout',
      {
        version: '1.2.0',
        platform: 'ios',
        runtime: 'hermes',
        channel: 'production',
        files: [
          { path: manifest, kind: 'manifest' },
          { path: container, kind: 'container' },
        ],
      },
      noopProgress,
      { confirm: async () => { publishConfirmed.push('yes'); return true; } },
      { json: false, out: () => {} },
    );

    expect(published).toBe(true);
    const upload = client.uploadRelease as ReturnType<typeof vi.fn>;
    expect(upload).toHaveBeenCalledTimes(1);
    // uploadRelease(orgSlug, appSlug, input) — the input is the third arg.
    const arg = upload.mock.calls[0]?.[2] as { files: Array<{ filename: string; kind: string }>; channel: string };
    expect(arg.files.map((f) => f.filename).sort()).toEqual(['main.container', 'mf-manifest.json']);
    expect(arg.files.every((f) => ['manifest', 'container'].includes(f.kind))).toBe(true);
    expect(arg.channel).toBe('production');
    expect(client.publish as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('rel-new');
    expect(publishConfirmed).toEqual(['yes']);
  });

  it('stays a draft when the user declines the publish confirmation', async () => {
    const manifest = await fixtureFile('mf-manifest.json', '{}');
    const client = fakeClient();
    const { published } = await runReleaseUpload(
      client,
      'acme',
      'checkout',
      { version: '1.2.0', platform: 'ios', runtime: 'hermes', channel: 'production', files: [{ path: manifest, kind: 'manifest' }] },
      noopProgress,
      { confirm: async () => false },
      { json: false, out: () => {} },
    );
    expect(published).toBe(false);
    expect(client.publish as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });

  it('reports progress stages in order', async () => {
    const manifest = await fixtureFile('mf-manifest.json', '{}');
    const client = fakeClient();
    const stages: string[] = [];
    await runReleaseUpload(
      client,
      'acme',
      'checkout',
      { version: '1.2.0', platform: 'ios', runtime: 'hermes', channel: 'production', files: [{ path: manifest, kind: 'manifest' }] },
      { onStage: (stage) => { stages.push(stage); } },
      { confirm: async () => true },
      { json: false, out: () => {} },
    );
    expect(stages).toEqual(['draft', 'complete', 'publish']);
  });

  it('surfaces a missing file before any draft is created', async () => {
    const client = fakeClient();
    await expect(
      runReleaseUpload(
        client,
        'acme',
        'checkout',
        { version: '1.2.0', platform: 'ios', runtime: 'hermes', channel: 'production', files: [{ path: '/nope/missing.json', kind: 'manifest' }] },
        noopProgress,
        { confirm: async () => true },
        { json: false, out: () => {} },
      ),
    ).rejects.toThrow();
    expect(client.uploadRelease as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });
});
