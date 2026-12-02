import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  DeviceClient,
  OfflineError,
  isResolveResponse,
  MemoryStorageAdapter,
  resolveCacheKey,
  verifyBundleIntegrity,
} from '../src/index.js';
import type { ResolveResponse, ResolveStorageAdapter } from '../src/index.js';

const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url));

async function fixture(name: string): Promise<unknown> {
  return JSON.parse(await readFile(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

const resolve200 = (await fixture('resolve-200.json')) as ResolveResponse;

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function errorResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function clientFor(impl: ReturnType<typeof vi.fn>): DeviceClient {
  return new DeviceClient({
    baseUrl: 'https://api.flota.test',
    appKey: 'flota_dev_key_1',
    appSlug: 'checkout-mini',
    fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
  });
}

describe('DeviceClient.resolve — pinned contract', () => {
  it('parses exactly the Go contract-test key set', async () => {
    const impl = vi.fn().mockResolvedValue(okResponse(resolve200));
    const client = clientFor(impl);
    const res = await client.resolve({ platform: 'ios', runtime: 'hermes' });
    expect(Object.keys(res).sort()).toEqual(['app', 'cache', 'channel', 'entry', 'integrity', 'release']);
    expect(res.entry).toContain('mf-manifest.json');
    expect(res.integrity.sha256).toEqual(expect.any(String));
    expect(res.cache.maxAgeSec).toEqual(expect.any(Number));
    expect(res.channel).toBe('production');
    expect(res.app).toBe('checkout-mini');
  });

  it('surfaces rollout fields read-only when the server sends them', async () => {
    const rollout200 = (await fixture('resolve-200-rollout.json')) as ResolveResponse;
    const impl = vi.fn().mockResolvedValue(okResponse(rollout200));
    const client = clientFor(impl);
    const res = await client.resolve({ deviceId: '018f0000-0000-7000-8000-000000000000' });
    expect(res.rollout).toEqual({ percentage: 25, in_cohort: true });
    // Old fixtures (no rollout key) still parse — the field is optional.
    expect(resolve200.rollout).toBeUndefined();
    // The guard accepts both shapes for cache read-back.
    expect(isResolveResponse(rollout200)).toBe(true);
    expect(isResolveResponse(resolve200)).toBe(true);
  });

  it('sends the app key header and query params (GET /device/v1/resolve)', async () => {
    const impl = vi.fn().mockResolvedValue(okResponse(resolve200));
    const client = clientFor(impl);
    await client.resolve({ platform: 'ios', runtime: 'hermes', hostVersion: '5.4.0', deviceId: '018f0000-0000-7000-8000-000000000000' });
    expect(impl).toHaveBeenCalledTimes(1);
    const [url, init] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/device/v1/resolve?');
    expect(url).toContain('app=checkout-mini');
    expect(url).toContain('channel=production');
    expect(url).toContain('platform=ios');
    expect(url).toContain('runtime=hermes');
    expect(url).toContain('hostVersion=5.4.0');
    expect((init.headers as Record<string, string>)['X-FloTA-App-Key']).toBe('flota_dev_key_1');
    expect(init.method).toBe('GET');
  });

  it('omits unset optional params', async () => {
    const impl = vi.fn().mockResolvedValue(okResponse(resolve200));
    const client = clientFor(impl);
    await client.resolve();
    const [url] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain('platform=');
    expect(url).not.toContain('hostVersion=');
  });
});

describe('DeviceClient.resolve — failure paths (mirrors Go TestResolveAuthAndMissPaths)', () => {
  it('401 unknown key propagates as ApiError', async () => {
    const impl = vi.fn().mockResolvedValue(errorResponse(401, await fixture('resolve-401.json')));
    const client = clientFor(impl);
    await expect(client.resolve()).rejects.toMatchObject({ status: 401 });
  });

  it('404 resolve_miss propagates as ApiError (server records the miss)', async () => {
    const impl = vi.fn().mockResolvedValue(errorResponse(404, await fixture('resolve-404.json')));
    const client = clientFor(impl);
    const err = client.resolve({ channel: 'beta' }).catch((e: unknown) => e);
    await expect(err).resolves.toBeInstanceOf(ApiError);
    await expect(err).resolves.toMatchObject({ status: 404 });
  });

  it('409 surfaces the failed constraint via constraintOf', async () => {
    const body = await fixture('resolve-409.json');
    const impl = vi.fn().mockResolvedValue(errorResponse(409, body));
    const client = clientFor(impl);
    const caught = await client.resolve({ runtime: 'hermes' }).catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(ApiError);
    expect(DeviceClient.constraintOf(caught)).toBe('runtime: release is jsc, device asked for hermes');
  });

  it('network failure without cache throws OfflineError', async () => {
    const impl = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const client = clientFor(impl);
    await expect(client.resolve()).rejects.toBeInstanceOf(OfflineError);
  });
});

describe('DeviceClient offline fallback', () => {
  it('falls back to the last cached resolve for the channel when the network is down', async () => {
    const impl = vi.fn()
      .mockResolvedValueOnce(okResponse(resolve200))
      .mockRejectedValue(new TypeError('fetch failed'));
    const client = clientFor(impl);
    const first = await client.resolve({ platform: 'ios' });
    const second = await client.resolve({ platform: 'ios' });
    // The client always tries the network first (the device may be back
    // online); the cache only serves the offline fallback, same object.
    expect(impl).toHaveBeenCalledTimes(2);
    expect(second).toBe(first);
    expect(client.cachedResolve()).toBe(first);
  });

  it('caches per channel', async () => {
    const beta = { ...resolve200, channel: 'beta', release: 'beta-1' };
    const impl = vi.fn()
      .mockResolvedValueOnce(okResponse(resolve200))
      .mockResolvedValueOnce(okResponse(beta));
    const client = clientFor(impl);
    await client.resolve({ channel: 'production' });
    await client.resolve({ channel: 'beta' });
    expect(client.cachedResolve('production')?.release).toBe('2026.12.02-1');
    expect(client.cachedResolve('beta')?.release).toBe('beta-1');
  });
});

describe('DeviceClient bundle fetch', () => {
  it('fetches a presigned URL and verifies integrity.sha256', async () => {
    const bytes = new TextEncoder().encode('mf-manifest-bytes');
    const impl = vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }));
    const client = clientFor(impl);
    const data = await client.fetchBundle(resolve200.entry);
    expect(new TextDecoder().decode(data)).toBe('mf-manifest-bytes');
    await expect(verifyBundleIntegrity(data, resolve200.integrity.sha256)).resolves.toBe(false); // fixture sha is not the bytes'
    await expect(verifyBundleIntegrity(data, (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'))).resolves.toBe(true);
  });

  it('fetches by key through /device/v1/bundles with the app key header', async () => {
    const impl = vi.fn().mockResolvedValue(new Response('chunk', { status: 200 }));
    const client = clientFor(impl);
    await client.fetchBundleByKey('org-acme/app-checkout/1.0.0/ios/hermes/chunk.0.js');
    const [url, init] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.flota.test/device/v1/bundles/org-acme/app-checkout/1.0.0/ios/hermes/chunk.0.js');
    expect((init.headers as Record<string, string>)['X-FloTA-App-Key']).toBe('flota_dev_key_1');
  });
});

describe('DeviceClient persistent resolve cache (T1)', () => {
  function storageClient(
    impl: ReturnType<typeof vi.fn>,
    storage: ResolveStorageAdapter,
    onStorageError?: (err: unknown) => void,
  ): DeviceClient {
    return new DeviceClient({
      baseUrl: 'https://api.flota.test',
      appKey: 'flota_dev_key_1',
      appSlug: 'checkout-mini',
      fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
      storage,
      onStorageError,
    });
  }

  it('resolveCacheKey is namespaced per app and channel', () => {
    expect(resolveCacheKey('checkout-mini', 'production')).toBe('flota:resolve:checkout-mini:production');
    expect(resolveCacheKey('checkout-mini', 'beta')).not.toBe(resolveCacheKey('checkout-mini', 'production'));
    expect(resolveCacheKey('other-app', 'production')).not.toBe(resolveCacheKey('checkout-mini', 'production'));
  });

  it('isResolveResponse accepts a real resolve and rejects corrupt entries', () => {
    expect(isResolveResponse(resolve200)).toBe(true);
    expect(isResolveResponse(null)).toBe(false);
    expect(isResolveResponse({ app: 'x' })).toBe(false);
    expect(isResolveResponse({ ...resolve200, integrity: { sha256: 42 } })).toBe(false);
    expect(isResolveResponse({ ...resolve200, cache: { maxAgeSec: '60' } })).toBe(false);
  });

  it('persists a successful resolve per channel', async () => {
    const storage = new MemoryStorageAdapter();
    const impl = vi.fn().mockResolvedValue(okResponse(resolve200));
    const client = storageClient(impl, storage);
    await client.resolve({ channel: 'production' });
    const stored = JSON.parse((await storage.getItem(resolveCacheKey('checkout-mini', 'production'))) ?? 'null') as ResolveResponse | null;
    expect(stored).toEqual(resolve200);
    await expect(storage.getItem(resolveCacheKey('checkout-mini', 'beta'))).resolves.toBeNull();
  });

  it('survives a fresh client over the same adapter: last-good served offline', async () => {
    const storage = new MemoryStorageAdapter();
    const online = vi.fn().mockResolvedValue(okResponse(resolve200));
    const first = storageClient(online, storage);
    const onlineRes = await first.resolve({ channel: 'production' });
    expect(onlineRes.release).toBe(resolve200.release);

    // Fresh process: new client, same persisted storage, network down.
    const offline = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const second = storageClient(offline, storage);
    expect(second.cachedResolve()).toBeUndefined(); // memory cache starts empty
    const served = await second.resolve({ channel: 'production' });
    expect(served.release).toBe(resolve200.release);
    expect(served).not.toBe(resolve200); // parsed back from storage, not the same object
    // The hydrated entry is promoted into the memory cache for sync access.
    expect(second.cachedResolve('production')).toEqual(served);
    expect(offline).toHaveBeenCalledTimes(1); // network tried first, then fallback
  });

  it('hydrate() loads persisted state so cachedResolve is sync-readable', async () => {
    const storage = new MemoryStorageAdapter();
    const online = vi.fn().mockResolvedValue(okResponse(resolve200));
    await storageClient(online, storage).resolve({ channel: 'beta' });

    const offline = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const fresh = storageClient(offline, storage);
    const hydrated = await fresh.hydrate('beta');
    expect(hydrated?.release).toBe(resolve200.release);
    expect(fresh.cachedResolve('beta')?.release).toBe(resolve200.release);
  });

  it('a storage write failure surfaces via onStorageError and never breaks resolve', async () => {
    const failing: ResolveStorageAdapter = {
      getItem: () => Promise.resolve(null),
      setItem: () => Promise.reject(new Error('disk unavailable')),
    };
    const onStorageError = vi.fn();
    const impl = vi.fn().mockResolvedValue(okResponse(resolve200));
    const client = storageClient(impl, failing, onStorageError);
    // Online resolve still succeeds (persist failure surfaced, not thrown).
    await expect(client.resolve({ channel: 'production' })).resolves.toEqual(resolve200);
    expect(onStorageError).toHaveBeenCalledTimes(1);
  });

  it('a storage read failure surfaces via onStorageError and degrades to OfflineError', async () => {
    const failing: ResolveStorageAdapter = {
      getItem: () => Promise.reject(new Error('disk unavailable')),
      setItem: () => Promise.resolve(),
    };
    const onStorageError = vi.fn();
    const offline = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const client = storageClient(offline, failing, onStorageError);
    await expect(client.resolve({ channel: 'production' })).rejects.toBeInstanceOf(OfflineError);
    expect(onStorageError).toHaveBeenCalledTimes(1);
  });

  it('ignores persisted entries with an unexpected shape', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.setItem(resolveCacheKey('checkout-mini', 'production'), '{"version":1}');
    const onStorageError = vi.fn();
    const offline = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const client = storageClient(offline, storage, onStorageError);
    await expect(client.resolve({ channel: 'production' })).rejects.toBeInstanceOf(OfflineError);
    expect(onStorageError).toHaveBeenCalledTimes(1);
  });
});
