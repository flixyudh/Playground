/**
 * Release promote (Tier 1 surface): client-side guard mirrors the server's
 * CanPromote rule; the mocked-server smoke proves the SDK request path
 * (route, bearer header, body) against a real HTTP server.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { FlotaClient } from '@flota/sdk';
import { runReleasePromote } from '../src/releases.js';
import { CliError } from '../src/errors.js';
import { fakeClient, makeRelease } from './helpers.js';

const printOpts = { json: false, out: (t: string) => lines.push(t) };
const lines: string[] = [];

describe('runReleasePromote (unit, fakeClient)', () => {
  it('refuses an invalid --to value before any HTTP call', async () => {
    const client = fakeClient();
    await expect(
      runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'prod', printOpts),
    ).rejects.toThrow(/--to must be one of/);
    expect(client.promoteRelease as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });

  it('refuses a backward promote with a rollback hint', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async () => ({
        release: makeRelease('rel-1', '1.0.0', 'published', 'production'),
        artifacts: [],
      })),
    });
    await expect(
      runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'staging', printOpts),
    ).rejects.toThrow(/backward/);
    expect(client.promoteRelease as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });

  it('refuses a same-environment promote as a no-op', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async () => ({
        release: makeRelease('rel-1', '1.0.0', 'published', 'beta'),
        artifacts: [],
      })),
    });
    await expect(
      runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'beta', printOpts),
    ).rejects.toThrow(/already on beta/);
  });

  it('promotes forward, delegates to the SDK, and prints provenance', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async () => ({
        release: makeRelease('rel-1', '1.0.0', 'published', 'staging'),
        artifacts: [],
      })),
    });
    lines.length = 0;
    const result = await runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'beta', printOpts);
    expect(result.promoted).toBe(true);
    expect(client.promoteRelease as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      'acme',
      'checkout',
      'rel-1',
      'beta',
    );
    expect(lines.join('\n')).toContain('promoted from rel-1');
  });

  it('--json prints the promoted release object', async () => {
    const client = fakeClient({
      getRelease: vi.fn(async () => ({
        release: makeRelease('rel-1', '1.0.0', 'published', 'staging'),
        artifacts: [],
      })),
    });
    const jsons: string[] = [];
    await runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'beta', { json: true, out: (t) => jsons.push(t) });
    expect(JSON.parse(jsons.join(''))).toMatchObject({
      id: 'rel-promoted',
      promoted_from_release_id: 'rel-1',
    });
  });
});

describe('runReleasePromote (mocked-server smoke)', () => {
  let server: Server;
  let baseUrl: string;
  let requests: Array<{ method: string; url: string; auth?: string; body: string }>;
  let responder: (req: { method: string; url: string }, body: string) => { status: number; body: string };
  /** Default: every GET release serves a staging-channel release; promote replies via `promoteReply`. */
  let promoteReply: () => { status: number; body: string };
  let sourceChannel = 'staging';

  beforeAll(async () => {
    promoteReply = () => ({ status: 200, body: '{}' });
    responder = ({ method, url }) => {
      if (method === 'GET' && /\/releases\/[^/]+$/.test(url)) {
        return {
          status: 200,
          body: JSON.stringify({ release: makeRelease('rel-1', '1.0.0', 'published', sourceChannel), artifacts: [] }),
        };
      }
      return promoteReply();
    };
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => { body += c; });
      req.on('end', () => {
        requests.push({
          method: req.method ?? '',
          url: req.url ?? '',
          auth: req.headers.authorization,
          body,
        });
        const out = responder({ method: req.method ?? '', url: req.url ?? '' }, body);
        res.writeHead(out.status, { 'content-type': 'application/json' });
        res.end(out.body);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    } else {
      throw new Error('mock server failed to bind');
    }
  });

  afterAll(() => {
    server.close();
  });

  it('success: POSTs the promote route with the bearer header and to-env body', async () => {
    promoteReply = () => ({
      status: 200,
      body: JSON.stringify({ ...makeRelease('rel-new-prod', '1.0.0', 'published', 'production'), promoted_from_release_id: 'rel-1' }),
    });
    requests = [];
    const client = new FlotaClient({ baseUrl, auth: { kind: 'bearer', token: 'tok_ci' } });
    const result = await runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'production', {
      json: false,
      out: () => {},
    });
    expect(result.promoted).toBe(true);
    const req = requests.find((r) => r.method === 'POST');
    expect(req?.method).toBe('POST');
    expect(req?.url).toBe('/api/v1/orgs/acme/apps/checkout/releases/rel-1/promote');
    expect(req?.auth).toBe('Bearer tok_ci');
    expect(JSON.parse(req?.body ?? '{}')).toMatchObject({ to: 'production' });
  });

  it('403: maps to the Not-allowed CliError', async () => {
    promoteReply = () => ({ status: 403, body: JSON.stringify({ error: 'promote requires publish permission' }) });
    requests = [];
    const client = new FlotaClient({ baseUrl, auth: { kind: 'bearer', token: 'tok_ci' } });
    await expect(
      runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'production', { json: false, out: () => {} }),
    ).rejects.toMatchObject({
      name: 'CliError',
      exitCode: 1,
      message: expect.stringContaining('Not allowed'),
    });
    expect(requests.filter((r) => r.url.includes('/promote'))).toHaveLength(1);
  });

  it('backward-refusal: fires client-side, zero promote calls', async () => {
    promoteReply = () => ({ status: 200, body: '{}' });
    sourceChannel = 'production';
    requests = [];
    const client = new FlotaClient({ baseUrl, auth: { kind: 'bearer', token: 'tok_ci' } });
    // The mock serves a production-channel release; promoting it to staging
    // is backward — the guard must refuse before the promote route is hit.
    await expect(
      runReleasePromote(client, 'acme', 'checkout', 'rel-1', 'staging', { json: false, out: () => {} }),
    ).rejects.toBeInstanceOf(CliError);
    expect(requests.filter((r) => r.url.includes('/promote'))).toHaveLength(0);
    sourceChannel = 'staging';
  });
});
