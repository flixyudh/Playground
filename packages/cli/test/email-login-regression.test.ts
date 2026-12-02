/**
 * Regression (PR #11 review): `flota login --email` must parse and run
 * without --token. The --token option is optional-valued, so an absent
 * flag must resolve to token-mode-off — not throw '--token needs a
 * token value'. Drives the real main() argv flow end to end.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/commands.js';
import { loadConfig } from '../src/config.js';

describe('login --email without --token (regression)', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete process.env.FLOTA_CONFIG_DIR;
  });

  it('runs email/password login when --token is absent', async () => {
    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-test-'));

    const loginCalls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/login')) {
        loginCalls.push({ url, body: String(init?.body) });
        const headers = new Headers();
        headers.append('set-cookie', 'flota_access=acc; Path=/; HttpOnly');
        headers.append('set-cookie', 'flota_refresh=ref; Path=/; HttpOnly');
        return new Response(null, { status: 200, headers });
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    }));

    // --password-stdin reads the password from process.stdin; the CLI Buffers
    // the chunks, so the stub must emit Buffers, not strings.
    const originalStdin = process.stdin;
    Object.defineProperty(process, 'stdin', {
      value: Readable.from([Buffer.from('s3cret\n')]),
      configurable: true,
    });
    try {
      // --server supplies the non-interactive server URL (without it the
      // non-interactive path has none — interactive prompts own that default).
      const exitCode = await main([
        'login',
        '--email',
        'a@b.c',
        '--password-stdin',
        '--server',
        'http://localhost:9000',
      ]);
      expect(exitCode).toBe(0);
      expect(loginCalls).toHaveLength(1);
      const [login] = loginCalls;
      expect(login).toBeDefined();
      if (!login) return;
      expect(JSON.parse(login.body)).toEqual({ email: 'a@b.c', password: 's3cret' });
      const config = await loadConfig();
      expect(config.session?.email).toBe('a@b.c');
      expect(config.session?.accessToken).toBe('acc');
    } finally {
      Object.defineProperty(process, 'stdin', { value: originalStdin, configurable: true });
    }
  });
});
