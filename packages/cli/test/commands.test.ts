/** Command wiring tests against a mocked SDK client. */

import { describe, expect, it, vi } from 'vitest';
import { runOrgList, runOrgSwitch } from '../src/orgs.js';
import { runAppList, runAppRegister, runTokenCreate, runTokenRevoke } from '../src/apps.js';
import { runReleaseList, runChannelList, runChannelRollout, runPublish } from '../src/releases.js';
import { fakeClient } from './helpers.js';
import { configPath } from '../src/config.js';
import { mkdtemp } from 'node:fs/promises';

const out = () => {};
const printOpts = { json: false, out };

describe('list commands', () => {
  it('orgs: renders a paged table and honors --json', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runOrgList(client, { json: false, page: 0, out: (t) => lines.push(t) });
    expect(lines.join('\n')).toContain('acme');

    const jsons: string[] = [];
    await runOrgList(client, { json: true, page: 0, out: (t) => jsons.push(t) });
    expect(JSON.parse(jsons.join(''))).toEqual([expect.objectContaining({ slug: 'acme' })]);
  });

  it('apps: lists the org flag or current org', async () => {
    const client = fakeClient();
    await runAppList(client, { json: false, out, page: 0, org: 'other' }, 'acme');
    expect(client.listApps as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('other');
  });

  it('releases and channels: hit the right paths', async () => {
    const client = fakeClient();
    await runReleaseList(client, 'acme', 'checkout', { json: false, out, page: 0, org: 'acme' });
    expect(client.listReleases as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'checkout');
    await runChannelList(client, 'acme', 'checkout', { json: false, out, page: 0, org: 'acme' });
    expect(client.listChannels as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'checkout');
  });
});

describe('mutations', () => {
  it('org switch verifies membership, then persists', async () => {
    const { loadConfig } = await import('../src/config.js');
    process.env.FLOTA_CONFIG_DIR = await mkdtemp('/tmp/flota-test-');
    const client = fakeClient();
    await runOrgSwitch(client, { serverUrl: 'http://x', currentOrg: null, session: null, apiToken: null }, 'acme');
    expect(client.getOrg as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme');
    const config = await loadConfig();
    expect(config.currentOrg).toBe('acme');
    expect(configPath()).toContain('flota-test-');
  });

  it('app register validates kind and forwards fields', async () => {
    const client = fakeClient();
    await runAppRegister(client, 'acme', { name: 'Checkout', slug: undefined, kind: 'host', bundleId: 'com.x', minHostVersion: '5.4.0' }, printOpts);
    expect(client.createApp as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', expect.objectContaining({ kind: 'host' }));
  });

  it('token create shows the plaintext once; revoke calls the API', async () => {
    const lines: string[] = [];
    const client = fakeClient();
    await runTokenCreate(client, 'acme', { name: 'ci' }, { json: false, out: (t) => lines.push(t) });
    expect(lines.join('\n')).toContain('flota_secret');
    await runTokenRevoke(client, 'acme', 'tok_1', printOpts);
    expect(client.revokeAPIToken as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'tok_1');
  });

  it('publish delegates to the client', async () => {
    const client = fakeClient();
    await runPublish(client, 'rel-1', printOpts);
    expect(client.publish as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('rel-1');
  });

  it('channels rollout: relays the percentage and reports state', async () => {
    const lines: string[] = [];
    const client = fakeClient();
    await runChannelRollout(client, 'acme', 'checkout', 'production', 25, { json: false, out: (t) => lines.push(t) });
    expect(client.updateChannelRollout as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'checkout', 'production', 25);
    expect(lines.join('\n')).toContain('25%');
    expect(lines.join('\n')).toContain('partial');

    // --json prints the channel payload instead of prose.
    const jsons: string[] = [];
    await runChannelRollout(client, 'acme', 'checkout', 'production', 100, { json: true, out: (t) => jsons.push(t) });
    expect(JSON.parse(jsons.join(''))).toEqual(expect.objectContaining({ rollout_percentage: 100 }));
  });

  it('channels rollout: rejects out-of-range and non-integer percentages before calling the API', async () => {
    const client = fakeClient();
    for (const bad of [-1, 101, 12.5]) {
      await expect(runChannelRollout(client, 'acme', 'checkout', 'production', bad, printOpts)).rejects.toThrow(/between 0 and 100/);
    }
    expect(client.updateChannelRollout as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });
});
