import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createFlota } from '../src/flota.js';
import { createScriptResolver, isContainerScript, normalizeVerify } from '../src/repack.js';
import { DeviceClient, IntegrityMismatchError } from '../src/index.js';
import type { ResolveResponse } from '../src/types.js';

const resolve200 = JSON.parse(
  await readFile(fileURLToPath(new URL('./fixtures/resolve-200.json', import.meta.url)), 'utf8'),
) as ResolveResponse;

function deviceFor(impl: ReturnType<typeof vi.fn>): DeviceClient {
  return new DeviceClient({
    baseUrl: 'https://api.flota.test',
    appKey: 'k',
    appSlug: 'checkout-mini',
    fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
  });
}

describe('ScriptManager resolver adapter', () => {
  it('maps the container script id to the presigned entry URL', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify(resolve200), { status: 200 }));
    const resolver = createScriptResolver(deviceFor(impl), { remoteName: 'checkout-mini', channel: 'production' });
    const resolution = await resolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    expect(resolution).toEqual({ url: resolve200.entry, cache: false });
  });

  it('matches the Re.Pack container forms and passes through chunks', async () => {
    expect(isContainerScript('checkout-mini', 'checkout-mini')).toBe(true);
    expect(isContainerScript('app_checkout-mini', 'checkout-mini')).toBe(true);
    expect(isContainerScript('checkout-mini.bundle', 'checkout-mini')).toBe(true);
    expect(isContainerScript('some-chunk-id', 'checkout-mini')).toBe(false);
  });

  it('returns undefined for non-container scripts so the next resolver runs', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify(resolve200), { status: 200 }));
    const resolver = createScriptResolver(deviceFor(impl), { remoteName: 'checkout-mini' });
    await expect(resolver({ scriptId: 'some-chunk-id', caller: 'loadScript' })).resolves.toBeUndefined();
    expect(impl).not.toHaveBeenCalled();
  });

  it('never client-caches the presigned entry', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify(resolve200), { status: 200 }));
    const resolver = createScriptResolver(deviceFor(impl), { remoteName: 'checkout-mini' });
    const resolution = await resolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    expect(resolution?.cache).toBe(false);
  });
});

describe('script resolver with integrity verification (T2)', () => {
  const CONTAINER_BYTES = new TextEncoder().encode('container-script-bytes');
  const CONTAINER_SHA = createHash('sha256').update(CONTAINER_BYTES).digest('hex');
  const verifiedResolve: ResolveResponse = {
    ...resolve200,
    integrity: { sha256: CONTAINER_SHA },
  };

  function verifyDevice(impl: ReturnType<typeof vi.fn>): DeviceClient {
    return deviceFor(impl);
  }

  it('verify: true fetches the container, verifies the sha, and serves the entry', async () => {
    const impl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(verifiedResolve), { status: 200 }))
      .mockResolvedValueOnce(new Response(CONTAINER_BYTES, { status: 200 }));
    const resolver = createScriptResolver(verifyDevice(impl), { remoteName: 'checkout-mini', verify: true });
    await expect(resolver({ scriptId: 'checkout-mini', caller: 'loadScript' })).resolves.toEqual({
      url: verifiedResolve.entry,
      cache: false,
    });
    expect(impl).toHaveBeenCalledTimes(2); // resolve + container fetch
    const [bundleUrl] = impl.mock.calls[1] as [string, RequestInit];
    expect(bundleUrl).toBe(verifiedResolve.entry);
  });

  it('verify: true throws IntegrityMismatchError when the sha does not match', async () => {
    const impl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(resolve200), { status: 200 })) // fixture sha matches nothing
      .mockResolvedValueOnce(new Response(CONTAINER_BYTES, { status: 200 }));
    const resolver = createScriptResolver(verifyDevice(impl), { remoteName: 'checkout-mini', verify: true });
    const caught = await resolver({ scriptId: 'checkout-mini', caller: 'loadScript' }).catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(IntegrityMismatchError);
    expect((caught as IntegrityMismatchError).response.release).toBe(resolve200.release);
    expect((caught as IntegrityMismatchError).actualSha256).toBe(CONTAINER_SHA);
  });

  it('a mismatch triggers the fallback hook and serves its replacement', async () => {
    const onMismatch = vi.fn().mockResolvedValue({ url: 'file://bundled-fallback.js', cache: true });
    const impl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(resolve200), { status: 200 }))
      .mockResolvedValueOnce(new Response(CONTAINER_BYTES, { status: 200 }));
    const resolver = createScriptResolver(verifyDevice(impl), {
      remoteName: 'checkout-mini',
      verify: { onMismatch },
    });
    await expect(resolver({ scriptId: 'checkout-mini', caller: 'loadScript' })).resolves.toEqual({
      url: 'file://bundled-fallback.js',
      cache: true,
    });
    expect(onMismatch).toHaveBeenCalledTimes(1);
    const info = onMismatch.mock.calls[0]?.[0] as { response: ResolveResponse; expectedSha256: string; actualSha256: string };
    expect(info.response.release).toBe(resolve200.release);
    expect(info.expectedSha256).toBe(resolve200.integrity.sha256);
    expect(info.actualSha256).toBe(CONTAINER_SHA);
  });

  it('a mismatch hook returning undefined defers to the next resolver', async () => {
    const impl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(resolve200), { status: 200 }))
      .mockResolvedValueOnce(new Response(CONTAINER_BYTES, { status: 200 }));
    const resolver = createScriptResolver(verifyDevice(impl), {
      remoteName: 'checkout-mini',
      verify: { onMismatch: () => undefined },
    });
    await expect(resolver({ scriptId: 'checkout-mini', caller: 'loadScript' })).resolves.toBeUndefined();
  });

  it('verification is off by default — no container fetch', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify(resolve200), { status: 200 }));
    const resolver = createScriptResolver(verifyDevice(impl), { remoteName: 'checkout-mini' });
    await resolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    expect(impl).toHaveBeenCalledTimes(1);
  });

  it('normalizeVerify pins the boolean/object forms', () => {
    expect(normalizeVerify(undefined)).toEqual({ enabled: false });
    expect(normalizeVerify(false)).toEqual({ enabled: false });
    expect(normalizeVerify(true)).toEqual({ enabled: true });
    expect(normalizeVerify({})).toEqual({ enabled: true });
    const onMismatch = (): undefined => undefined;
    expect(normalizeVerify({ enabled: false, onMismatch })).toEqual({ enabled: false, onMismatch });
  });
});

describe('createFlota one-line setup', () => {
  it('wires resolve, track, and flush together', async () => {
    const impl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(resolve200), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ accepted: 1, duplicates: 0 }), { status: 200 }));
    const flota = createFlota({
      serverUrl: 'https://api.flota.test',
      appKey: 'k',
      appSlug: 'checkout-mini',
      fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
      reporter: { flushIntervalMs: 0 },
      autoEvents: { open: false }, // manual track below is the thing under test
    });
    const res = await flota.resolve({ platform: 'ios' });
    expect(res.entry).toContain('mf-manifest.json');

    flota.track({ type: 'open', platform: 'ios', release_id: 'r1' });
    await flota.flush();

    const [resolveUrl, resolveInit] = impl.mock.calls[0] as [string, RequestInit];
    expect(resolveUrl).toContain('/device/v1/resolve');
    expect((resolveInit.headers as Record<string, string>)['X-FloTA-App-Key']).toBe('k');
    const [eventsUrl, eventsInit] = impl.mock.calls[1] as [string, RequestInit];
    expect(eventsUrl).toContain('/device/v1/events');
    expect(eventsInit.method).toBe('POST');
    const sent = JSON.parse(eventsInit.body as string) as { events: Array<Record<string, unknown>> };
    expect(sent.events).toHaveLength(1);
    expect(sent.events[0]).toMatchObject({ type: 'open', platform: 'ios' });
    expect(sent.events[0]?.['id']).toEqual(expect.any(String));
    flota.stop();
  });

  it('scriptResolver delegates to the device with the configured channel', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify(resolve200), { status: 200 }));
    const flota = createFlota({
      serverUrl: 'https://api.flota.test',
      appKey: 'k',
      appSlug: 'checkout-mini',
      channel: 'beta',
      fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
      reporter: { flushIntervalMs: 0 },
    });
    const resolution = await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    expect(resolution?.url).toBe(resolve200.entry);
    const [url] = impl.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('channel=beta');
    flota.stop();
  });
});
