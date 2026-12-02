/**
 * `flota releases watch`: polling to a terminal status, transition lines,
 * --json single object, timeout, and 404 mapping — against the fake client.
 */

import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '@flota/sdk';
import { clampIntervalMs, runReleaseWatch } from '../src/releases.js';
import { fakeClient, makeRelease } from './helpers.js';
import { main } from '../src/commands.js';

const noSleep = () => Promise.resolve();

/** Statuses the mock returns in sequence; the last repeats forever. */
function watchClient(statuses: Array<import('@flota/sdk').Release['status']>) {
  let call = 0;
  return fakeClient({
    getRelease: vi.fn(async (id: string) => {
      const status = statuses[Math.min(call, statuses.length - 1)] ?? 'draft';
      call += 1;
      return { release: makeRelease(id, '1.0.0', status), artifacts: [] };
    }),
  });
}

describe('clampIntervalMs', () => {
  it('enforces the 500ms floor', () => {
    expect(clampIntervalMs(2000)).toBe(2000);
    expect(clampIntervalMs(100)).toBe(500);
  });
});

describe('runReleaseWatch', () => {
  it('prints each status transition and exits 0 with a final line', async () => {
    const client = watchClient(['draft', 'published']);
    const lines: string[] = [];
    const final = await runReleaseWatch(client, 'rel-1', {
      json: false,
      intervalMs: 500,
      timeoutMs: 10_000,
      sleep: noSleep,
      out: (t) => lines.push(t),
    });
    expect(final.status).toBe('published');
    expect(lines).toEqual([
      'release rel-1 (v1.0.0) status: draft',
      'release rel-1 (v1.0.0) status: published',
    ]);
    // Transition printed on change only — no duplicate line for a repeat status.
    expect((client.getRelease as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
  });

  it('exits 0 immediately when the first poll is already terminal', async () => {
    const client = watchClient(['superseded']);
    const lines: string[] = [];
    const final = await runReleaseWatch(client, 'rel-1', {
      json: false,
      intervalMs: 500,
      timeoutMs: 10_000,
      sleep: noSleep,
      out: (t) => lines.push(t),
    });
    expect(final.status).toBe('superseded');
    expect(lines).toEqual(['release rel-1 (v1.0.0) status: superseded']);
    expect((client.getRelease as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });

  it('throws a non-zero CliError when the timeout expires on a draft', async () => {
    const client = watchClient(['draft']);
    await expect(
      runReleaseWatch(client, 'rel-1', {
        json: false,
        intervalMs: 500,
        timeoutMs: 1000,
        sleep: noSleep,
        out: () => {},
      }),
    ).rejects.toMatchObject({ name: 'CliError', exitCode: 1, message: expect.stringContaining('timed out') });
  });

  it('--json emits exactly one parseable object and no transition lines', async () => {
    const client = watchClient(['draft', 'draft', 'rolled_back']);
    const lines: string[] = [];
    await runReleaseWatch(client, 'rel-1', {
      json: true,
      intervalMs: 500,
      timeoutMs: 10_000,
      sleep: noSleep,
      out: (t) => lines.push(t),
    });
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? '');
    expect(parsed).toMatchObject({ id: 'rel-1', status: 'rolled_back' });
  });

  it('maps a 404 through toCliError into a clean non-zero error', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async () => {
        throw new ApiError(404, { error: 'release not found' });
      }),
    });
    await expect(
      runReleaseWatch(client, 'nope', {
        json: false,
        intervalMs: 500,
        timeoutMs: 10_000,
        sleep: noSleep,
        out: () => {},
      }),
    ).rejects.toMatchObject({ name: 'CliError', exitCode: 1, message: expect.stringContaining('Not found') });
  });
});

describe('releases watch — command wiring', () => {
  /** Capture main()'s stdout; commander's --help exits, so swallow that. */
  async function captureHelp(argv: string[]): Promise<string> {
    const lines: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => {
      lines.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await main(argv).catch(() => {});
    } finally {
      process.stdout.write = orig;
    }
    return lines.join('');
  }

  it('is registered in the releases help listing', async () => {
    const help = await captureHelp(['releases', '--help']);
    expect(help).toMatch(/watch \[options\] <id>/);
  });

  it('lists --interval and --timeout in its own help', async () => {
    const help = await captureHelp(['releases', 'watch', '--help']);
    expect(help).toContain('--interval');
    expect(help).toContain('--timeout');
    expect(help).toContain('minimum 500');
  });
});

/**
 * Mocked-server smoke: the real wiring (main → createContext → FlotaClient)
 * against a local HTTP server that answers GET /api/v1/releases/rel-1 with
 * draft once, then published — the same route the Go server registers.
 */
describe('releases watch — mocked-server smoke', () => {
  it('polls through the real command wiring and exits 0 on the terminal status', async () => {
    let polls = 0;
    const server = createServer((_req, res) => {
      polls += 1;
      const status = polls >= 2 ? 'published' : 'draft';
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          release: {
            id: 'rel-1', app_id: 'app_checkout', version: '1.0.0', platform: 'ios',
            runtime: 'hermes', status, release_channel: 'production',
            mf_manifest_key: 'k', published_at: status === 'draft' ? null : '2026-01-02T00:00:00Z',
            rolled_back_at: null, created_by: 'user_1',
            created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
          },
          artifacts: [],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;

    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-watch-smoke-'));
    const { saveConfig } = await import('../src/config.js');
    await saveConfig({
      serverUrl: `http://127.0.0.1:${port}`,
      currentOrg: 'acme',
      session: { accessToken: 'tok', refreshToken: 'ref', email: 'dev@acme.io' },
      apiToken: null,
    });

    const lines: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => {
      lines.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await main(['releases', 'watch', 'rel-1', '--interval', '500', '--timeout', '5000']);
      expect(code).toBe(0);
    } finally {
      process.stdout.write = orig;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    const out = lines.join('');
    expect(out).toContain('status: draft');
    expect(out).toContain('status: published');
    expect(polls).toBe(2);
  });
});
