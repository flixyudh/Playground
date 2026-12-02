/**
 * Token login (C1): bearer mode via the stored apiToken or FLOTA_TOKEN,
 * verified against the live API before persisting. The bearer assertion
 * pins that requests actually carry the Authorization header.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTokenLogin } from '../src/auth.js';
import { clientFrom } from '../src/context.js';
import { emptyConfig, loadConfig } from '../src/config.js';
import { fakeClient } from './helpers.js';

describe('runTokenLogin', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    delete process.env.FLOTA_CONFIG_DIR;
    delete process.env.FLOTA_TOKEN;
  });

  it('verifies the token via me() and persists it as bearer credentials', async () => {
    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-test-'));
    const client = fakeClient();
    await runTokenLogin({ client, serverUrl: 'http://localhost:9000', token: 'flota_ci_token' });
    expect(client.me as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(1);
    const config = await loadConfig();
    expect(config.apiToken).toBe('flota_ci_token');
    expect(config.serverUrl).toBe('http://localhost:9000');
    expect(config.session).toBeNull();
  });

  it('refuses to persist an invalid token (me() fails)', async () => {
    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-test-'));
    const client = fakeClient({ me: vi.fn(async () => { throw new Error('401'); }) });
    await expect(
      runTokenLogin({ client, serverUrl: 'http://localhost:9000', token: 'bad' }),
    ).rejects.toThrow();
    const config = await loadConfig();
    expect(config.apiToken).toBeNull();
  });
});

describe('clientFrom bearer modes', () => {
  it('stored apiToken: requests carry the Bearer Authorization header', async () => {
    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-test-'));
    const config = { ...emptyConfig(), apiToken: 'tok_stored' };
    const client = clientFrom(config);
    const calls: Array<{ url: string; auth?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, auth: (init?.headers as Record<string, string>)?.Authorization });
      return new Response(JSON.stringify({ user: {}, orgs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }));
    await client.me();
    expect(calls[0]?.auth).toBe('Bearer tok_stored');
    vi.unstubAllGlobals();
  });

  it('FLOTA_TOKEN wins over stored credentials', async () => {
    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-test-'));
    process.env.FLOTA_TOKEN = 'tok_env';
    const config = { ...emptyConfig(), apiToken: 'tok_stored' };
    const client = clientFrom(config);
    const calls: Array<{ auth?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: string, init?: RequestInit) => {
      calls.push({ auth: (init?.headers as Record<string, string>)?.Authorization });
      return new Response(JSON.stringify({ user: {}, orgs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }));
    await client.me();
    expect(calls[0]?.auth).toBe('Bearer tok_env');
    vi.unstubAllGlobals();
    delete process.env.FLOTA_TOKEN;
  });

  it('still refuses when neither token nor session exists', () => {
    expect(() => clientFrom(emptyConfig())).toThrow(/Not signed in/);
  });
});
