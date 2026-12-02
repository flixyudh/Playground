import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/http.js';
import { FlotaClient } from '../src/client.js';
import { canPromoteTo, isEnvironment } from '../src/index.js';
import type { Release, ReleaseCreated, User } from '../src/types.js';

const USER: User = {
  id: '018f0000-0000-7000-8000-000000000001',
  email: 'ada@example.com',
  name: 'Ada',
  email_verified_at: null,
  created_at: '2026-12-02T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
};

function ok(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

type Impl = ReturnType<typeof vi.fn>;

function client(impl: Impl, auth: { kind: 'bearer'; token: string } | { kind: 'cookie' } = { kind: 'bearer', token: 'tok_1' }): FlotaClient {
  return new FlotaClient({
    baseUrl: 'https://api.flota.test',
    auth,
    fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
  });
}

describe('FlotaClient auth methods', () => {
  it('login POSTs credentials to /api/v1/auth/login', async () => {
    const impl = vi.fn().mockResolvedValue(ok(USER));
    await client(impl).login({ email: 'ada@example.com', password: 'hunter22' });
    const [url, init] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.flota.test/api/v1/auth/login');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ email: 'ada@example.com', password: 'hunter22' });
  });

  it('bearer mode sends Authorization, cookie mode sends credentials', async () => {
    const impl = vi.fn().mockResolvedValue(ok(USER));
    await client(impl, { kind: 'bearer', token: 'flota_tok' }).me();
    const [url1, init1] = impl.mock.calls[0] as [string, RequestInit];
    expect(url1).toBe('https://api.flota.test/api/v1/me');
    expect((init1.headers as Record<string, string>)['Authorization']).toBe('Bearer flota_tok');

    const impl2 = vi.fn().mockResolvedValue(ok(USER));
    await client(impl2, { kind: 'cookie' }).me();
    const [, init2] = impl2.mock.calls[0] as [string, RequestInit];
    expect((init2.headers as Record<string, string>)['Authorization']).toBeUndefined();
    expect(init2.credentials).toBe('include');
  });

  it('covers register, refresh, logout, and password flows', async () => {
    const impl = vi
      .fn()
      .mockResolvedValueOnce(ok(USER, 201))
      .mockResolvedValueOnce(ok(USER))
      .mockResolvedValueOnce(ok({ logged_out: true }))
      .mockResolvedValueOnce(ok({ sent: true }))
      .mockResolvedValueOnce(ok({ reset: true }))
      .mockResolvedValueOnce(ok({ changed: true }))
      .mockResolvedValueOnce(ok({ verified: true }));
    const c = client(impl);
    await expect(c.register({ email: 'ada@example.com', password: 'hunter22', name: 'Ada' })).resolves.toEqual(USER);
    await expect(c.refresh()).resolves.toEqual(USER);
    await expect(c.logout()).resolves.toEqual({ logged_out: true });
    await expect(c.forgotPassword({ email: 'ada@example.com' })).resolves.toEqual({ sent: true });
    await expect(c.resetPassword({ token: 't', new_password: 'hunter23' })).resolves.toEqual({ reset: true });
    await expect(c.changePassword({ current_password: 'hunter22', new_password: 'hunter23' })).resolves.toEqual({ changed: true });
    await expect(c.verifyEmail({ token: 't' })).resolves.toEqual({ verified: true });
    expect(impl).toHaveBeenCalledTimes(7);
  });
});

describe('FlotaClient orgs, tokens, and error mapping', () => {
  it('creates and fetches an org', async () => {
    const org = { id: 'o1', name: 'Acme', slug: 'acme', created_at: '', updated_at: '' };
    const impl = vi.fn().mockResolvedValueOnce(ok(org, 201)).mockResolvedValueOnce(ok({ org, member_count: 1, role: 'owner' }));
    const c = client(impl);
    await expect(c.createOrg({ name: 'Acme' })).resolves.toEqual(org);
    await expect(c.getOrg('acme')).resolves.toEqual({ org, member_count: 1, role: 'owner' });
    const [createUrl, createInit] = impl.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe('https://api.flota.test/api/v1/orgs');
    expect(createInit.method).toBe('POST');
    const [getUrl] = impl.mock.calls[1] as [string, RequestInit];
    expect(getUrl).toBe('https://api.flota.test/api/v1/orgs/acme');
  });

  it('mints and revokes API tokens (plaintext shown once)', async () => {
    const tok = { id: 't1', user_id: 'u1', org_id: 'o1', name: 'ci', prefix: 'flota_ab', scopes: ['all'], last_used_at: null, revoked_at: null, created_at: '', updated_at: '', token: 'flota_ab_plaintext' };
    const impl = vi.fn().mockResolvedValueOnce(ok(tok, 201)).mockResolvedValueOnce(ok({ revoked: true }));
    const c = client(impl);
    await expect(c.createAPIToken('acme', { name: 'ci' })).resolves.toEqual(tok);
    await expect(c.revokeAPIToken('acme', 't1')).resolves.toEqual({ revoked: true });
    const [createUrl, createInit] = impl.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe('https://api.flota.test/api/v1/orgs/acme/api-tokens');
    expect(createInit.method).toBe('POST');
    const [revokeUrl] = impl.mock.calls[1] as [string, RequestInit];
    expect(revokeUrl).toBe('https://api.flota.test/api/v1/orgs/acme/api-tokens/t1');
  });

  it('throws ApiError with status and parsed body on failures', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'organization not found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
    const err = await client(impl).getOrg('nope').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
    expect((err as ApiError).body).toEqual({ error: 'organization not found' });
  });
});

describe('FlotaClient.promoteRelease — environments & promote (Tier 1)', () => {
  it('POSTs the target environment to the promote route and returns the promoted release', async () => {
    const promoted = JSON.parse(
      await readFile(fileURLToPath(new URL('./fixtures/promote-200.json', import.meta.url)), 'utf8'),
    ) as Release;
    const impl = vi.fn().mockResolvedValue(ok(promoted));
    const out = await client(impl).promoteRelease('acme', 'checkout-mini', promoted.id, 'beta');
    expect(out).toEqual(promoted);
    const [url, init] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.flota.test/api/v1/orgs/acme/apps/checkout-mini/releases/${promoted.id}/promote`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ to: 'beta' });
    expect(out.promoted_from_release_id).toBe(promoted.promoted_from_release_id);
  });

  it('canPromoteTo pins the environment order; isEnvironment gates reserved names', () => {
    expect(canPromoteTo('staging', 'beta')).toBe(true);
    expect(canPromoteTo('staging', 'production')).toBe(true);
    expect(canPromoteTo('beta', 'production')).toBe(true);
    expect(canPromoteTo('beta', 'staging')).toBe(false); // backward → rollback
    expect(canPromoteTo('production', 'staging')).toBe(false);
    expect(canPromoteTo('production', 'production')).toBe(false); // same-env no-op
    expect(canPromoteTo('staging', 'staging')).toBe(false);
    expect(isEnvironment('production')).toBe(true);
    expect(isEnvironment('canary')).toBe(false); // custom channels are not environments
  });
});

describe('FlotaClient release pipeline (draft → presigned PUT → complete)', () => {
  const releaseCreated: ReleaseCreated = {
    id: 'r1', app_id: 'a1', version: '1.0.0', platform: 'ios', runtime: 'hermes',
    status: 'draft', release_channel: 'production', mf_manifest_key: 'org/acme/app/1.0.0/ios/hermes/mf-manifest.json',
    published_at: null, rolled_back_at: null, created_by: null, created_at: '', updated_at: '',
    artifacts: [
      { id: 'ra1', release_id: 'r1', s3_key: 'org/acme/app/1.0.0/ios/hermes/mf-manifest.json', sha256: '', size_bytes: 3, kind: 'manifest', created_at: '', updated_at: '', upload_url: 'https://rustfs.test/put-manifest' },
      { id: 'ra2', release_id: 'r1', s3_key: 'org/acme/app/1.0.0/ios/hermes/index.bundle', sha256: '', size_bytes: 9, kind: 'container', created_at: '', updated_at: '', upload_url: 'https://rustfs.test/put-bundle' },
    ],
  };

  it('uploadRelease PUTs each file to its presigned URL then completes', async () => {
    const impl = vi.fn()
      .mockResolvedValueOnce(ok(releaseCreated, 201))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(ok({ release: { ...releaseCreated, artifacts: undefined }, app: 'app', complete: true }));
    const c = client(impl);
    const bytes = new TextEncoder().encode('mf-manifest');
    const result = await c.uploadRelease('acme', 'app', {
      version: '1.0.0',
      platform: 'ios',
      runtime: 'hermes',
      files: [
        { filename: 'mf-manifest.json', kind: 'manifest', data: bytes },
        { filename: 'index.bundle', kind: 'container', data: new Uint8Array(9) },
      ],
    });
    expect(result.completed.complete).toBe(true);
    const [, createInit] = impl.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(createInit.body as string) as { artifacts: Array<{ filename: string; size_bytes: number }> };
    expect(body.artifacts).toEqual([
      { filename: 'mf-manifest.json', size_bytes: 11, sha256: undefined, kind: 'manifest' },
      { filename: 'index.bundle', size_bytes: 9, sha256: undefined, kind: 'container' },
    ]);
    const [putUrl1, putInit1] = impl.mock.calls[1] as [string, RequestInit];
    expect(putUrl1).toBe('https://rustfs.test/put-manifest');
    expect(putInit1.method).toBe('PUT');
    expect((putInit1.headers as Record<string, string>)['content-type']).toBe('application/octet-stream');
    const [putUrl2] = impl.mock.calls[2] as [string, RequestInit];
    expect(putUrl2).toBe('https://rustfs.test/put-bundle');
    const [completeUrl, completeInit] = impl.mock.calls[3] as [string, RequestInit];
    expect(completeUrl).toBe('https://api.flota.test/api/v1/releases/r1/complete-upload');
    expect(completeInit.method).toBe('POST');
  });

  it('covers publish, rollback, delete, get, list', async () => {
    const { artifacts: _omitted, ...relBase } = releaseCreated;
    const rel = { ...relBase, status: 'published' };
    const impl = vi.fn()
      .mockResolvedValueOnce(ok(rel))
      .mockResolvedValueOnce(ok(rel))
      .mockResolvedValueOnce(ok({ deleted: true }))
      .mockResolvedValueOnce(ok({ release: rel, artifacts: [] }))
      .mockResolvedValueOnce(ok([rel]));
    const c = client(impl);
    await expect(c.publish('r1')).resolves.toMatchObject({ status: 'published' });
    await expect(c.rollback('r1')).resolves.toMatchObject({ status: 'published' });
    await expect(c.deleteRelease('r1')).resolves.toEqual({ deleted: true });
    await expect(c.getRelease('r1')).resolves.toMatchObject({ release: rel });
    await expect(c.listReleases('acme', 'app')).resolves.toHaveLength(1);
    const [, init0] = impl.mock.calls[0] as [string, RequestInit];
    expect(init0.method).toBe('POST');
    expect(impl.mock.calls[0]?.[0]).toContain('/releases/r1/publish');
    expect(impl.mock.calls[1]?.[0]).toContain('/releases/r1/rollback');
  });

  it('refuses to upload without files', async () => {
    const c = client(vi.fn());
    await expect(
      c.uploadRelease('acme', 'app', { version: '1.0.0', platform: 'ios', runtime: 'hermes', files: [] }),
    ).rejects.toThrow('at least one file');
  });
});

describe('FlotaClient apps, channels, analytics', () => {
  it('creates an app and mints a device key', async () => {
    const app = { id: 'a1', org_id: 'o1', name: 'Checkout Mini', slug: 'checkout-mini', kind: 'mini', bundle_id: '', min_host_version: '0.0.0', created_at: '', updated_at: '' };
    const impl = vi.fn().mockResolvedValueOnce(ok(app, 201)).mockResolvedValueOnce(ok({ key: 'flota_dev_plain', app_id: 'a1' }, 201));
    const c = client(impl);
    await expect(c.createApp('acme', { name: 'Checkout Mini', kind: 'mini' })).resolves.toEqual(app);
    await expect(c.mintDeviceKey('acme', 'checkout-mini')).resolves.toEqual({ key: 'flota_dev_plain', app_id: 'a1' });
    expect(impl.mock.calls[1]?.[0]).toContain('/apps/checkout-mini/device-key');
  });

  it('lists and creates channels', async () => {
    const ch = { id: 'c1', app_id: 'a1', name: 'beta', target_release_id: null, created_at: '', updated_at: '' };
    const impl = vi.fn().mockResolvedValueOnce(ok([ch])).mockResolvedValueOnce(ok(ch, 201));
    const c = client(impl);
    await expect(c.listChannels('acme', 'app')).resolves.toHaveLength(1);
    await expect(c.createChannel('acme', 'app', { name: 'beta' })).resolves.toEqual(ch);
  });

  it('builds analytics query params', async () => {
    const impl = vi.fn().mockResolvedValue(ok([{ bucket: '2026-12-01', group: 'ios', count: 5 }]));
    const rows = await client(impl).queryAnalytics('acme', 'app', {
      metric: 'open', from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z', groupBy: 'day', by: 'platform',
    });
    expect(rows).toHaveLength(1);
    const [url] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.flota.test/api/v1/orgs/acme/apps/app/analytics?metric=open&from=2026-12-01T00%3A00%3A00Z&to=2026-12-02T00%3A00%3A00Z&groupBy=day&by=platform',
    );
  });
});
