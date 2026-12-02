/** Login flow tests: cookie capture, persistence, failure mapping. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { runLogin, sessionFromResponse } from '../src/auth.js';
import { ApiError } from '@flota/sdk';

function loginResponse(status: number, cookies: string[]): Response {
  const res = new Response(null, { status });
  // Response headers cannot hold multiple Set-Cookie; construct via headers.
  const headers = new Headers();
  for (const c of cookies) headers.append('set-cookie', c);
  Object.defineProperty(res, 'headers', { value: headers });
  return res;
}

describe('sessionFromResponse', () => {
  it('extracts both session cookies', () => {
    const headers = new Headers();
    headers.append('set-cookie', 'flota_access=acc123; HttpOnly; Path=/');
    headers.append('set-cookie', 'flota_refresh=ref456; HttpOnly; Path=/');
    const session = sessionFromResponse(headers, 'dev@acme.io');
    expect(session).toEqual({ accessToken: 'acc123', refreshToken: 'ref456', email: 'dev@acme.io' });
  });

  it('returns null when cookies are missing', () => {
    expect(sessionFromResponse(new Headers(), 'dev@acme.io')).toBeNull();
  });
});

describe('runLogin', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.FLOTA_CONFIG_DIR;
  });

  const goodFetch = vi.fn(async () =>
    loginResponse(200, ['flota_access=a; Path=/', 'flota_refresh=r; Path=/']),
  );

  it('persists the session and server url, reports the email', async () => {
    process.env.FLOTA_CONFIG_DIR = await (
      await import('node:fs/promises')
    ).mkdtemp('/tmp/flota-test-');
    const capture = vi.fn();
    const email = await runLogin({
      fetchImpl: goodFetch,
      capture,
      prompt: async () => ({ email: 'dev@acme.io', password: 'pw', serverUrl: 'http://localhost:9000' }),
    });
    expect(email.email).toBe('dev@acme.io');
    expect(goodFetch).toHaveBeenCalledWith(
      'http://localhost:9000/api/v1/auth/login',
      expect.objectContaining({ method: 'POST' }),
    );
    const { loadConfig } = await import('../src/config.js');
    const config = await loadConfig();
    expect(config.serverUrl).toBe('http://localhost:9000');
    expect(config.session?.accessToken).toBe('a');
    expect(config.session?.refreshToken).toBe('r');
  });

  it('maps a 401 to ApiError, not a silent failure', async () => {
    await expect(
      runLogin({
        fetchImpl: vi.fn(async () => loginResponse(401, [])),
        capture: vi.fn(),
        prompt: async () => ({ email: 'dev@acme.io', password: 'bad', serverUrl: 'http://localhost:9000' }),
      }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('refuses to persist when the server sends no cookies', async () => {
    const { mkdtemp } = await import('node:fs/promises');
    process.env.FLOTA_CONFIG_DIR = await mkdtemp('/tmp/flota-test-');
    await expect(
      runLogin({
        fetchImpl: vi.fn(async () => loginResponse(200, [])),
        capture: vi.fn(),
        prompt: async () => ({ email: 'dev@acme.io', password: 'pw', serverUrl: 'http://localhost:9000' }),
      }),
    ).rejects.toThrow(/no session cookies/);
  });

  it('401 surfaces as a login hint via describeApiError', async () => {
    const { describeApiError } = await import('../src/errors.js');
    expect(describeApiError(401, 'invalid email or password')).toMatch(/flota login/);
    expect(new ApiError(403, { error: 'forbidden' }).status).toBe(403);
  });
});
