/**
 * Mocked-server smoke for `flota channels rollout`: the real command wiring
 * (main → createContext → FlotaClient) against a local HTTP server that
 * answers the PATCH rollout route — the same path the Go server registers.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/commands.js';

let server: Server;
let seenMethod = '';
let seenPath = '';
let seenBody = '';
const PORT = 4831;

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('channels rollout — mocked-server smoke', () => {
  it('PATCHes the rollout route through the real command wiring and prints state', async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        seenMethod = req.method ?? '';
        seenPath = req.url ?? '';
        seenBody = body;
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            id: 'ch_production',
            app_id: 'app_checkout',
            name: 'production',
            target_release_id: 'rel-2',
            rollout_percentage: JSON.parse(body || '{}').rollout_percentage ?? 100,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', () => resolve()));

    // Signed-in config pointing at the mocked server.
    process.env.FLOTA_CONFIG_DIR = await mkdtemp(join(tmpdir(), 'flota-smoke-'));
    const { saveConfig } = await import('../src/config.js');
    await saveConfig({
      serverUrl: `http://127.0.0.1:${PORT}`,
      currentOrg: 'acme',
      session: { accessToken: 'tok', refreshToken: 'ref', email: 'dev@acme.io' },
      apiToken: null,
    });

    const lines: string[] = [];
    const sink = (t: string) => lines.push(t);
    // Route process.stdout through the collector for the prose summary.
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => {
      sink(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await main(['channels', 'rollout', 'checkout', 'production', '--percent', '25']);
      expect(code).toBe(0);
    } finally {
      process.stdout.write = orig;
    }

    expect(seenMethod).toBe('PATCH');
    expect(seenPath).toBe('/api/v1/orgs/acme/apps/checkout/channels/production');
    expect(JSON.parse(seenBody)).toEqual({ rollout_percentage: 25 });
    expect(lines.join('')).toContain('25%');
    expect(lines.join('')).toContain('partial');
  });
});
