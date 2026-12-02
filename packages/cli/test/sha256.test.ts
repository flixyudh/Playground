/**
 * sha256 at upload (C7): the hash of a known fixture file is pinned, the
 * hash rides in the ArtifactInput sent to the SDK, and the summary prints it.
 */

import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runReleaseUpload, sha256Hex } from '../src/releases.js';
import { fakeClient } from './helpers.js';

// Pinned: sha256 of the exact bytes 'hello flota\n' (verified independently
// with `printf 'hello flota\n' | sha256sum`).
const FIXTURE_BODY = 'hello flota\n';
const FIXTURE_SHA = '52cdb524b199ccbb1762978a5209693cbbe5639acf0de1426afe198796ee509c';

describe('sha256Hex', () => {
  it('hashes a known fixture to the pinned digest', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flota-sha-'));
    const p = join(dir, 'mf-manifest.json');
    await writeFile(p, FIXTURE_BODY);
    const { readFile } = await import('node:fs/promises');
    const data = await readFile(p);
    expect(sha256Hex(new Uint8Array(data))).toBe(FIXTURE_SHA);
  });

  it('is deterministic for the same bytes', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(sha256Hex(bytes)).toBe(sha256Hex(bytes));
  });
});

describe('runReleaseUpload sha256', () => {
  it('sends the per-file sha256 in the ArtifactInput and prints it in the summary', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flota-sha-'));
    const manifest = join(dir, 'mf-manifest.json');
    await writeFile(manifest, FIXTURE_BODY);
    const client = fakeClient();
    const lines: string[] = [];

    await runReleaseUpload(
      client,
      'acme',
      'checkout',
      { version: '1.2.0', platform: 'ios', runtime: 'hermes', channel: 'production', files: [{ path: manifest, kind: 'manifest' }] },
      {},
      { confirm: async () => true },
      { json: false, out: (t) => lines.push(t) },
    );

    const upload = client.uploadRelease as ReturnType<typeof vi.fn>;
    const input = upload.mock.calls[0]?.[2] as { files: Array<{ filename: string; sha256?: string }> };
    expect(input.files[0]?.sha256).toBe(FIXTURE_SHA);
    expect(lines.join('\n')).toContain(FIXTURE_SHA);
  });
});
