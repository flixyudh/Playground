import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createFlota } from '../src/flota.js';
import { createScriptResolver, isContainerScript } from '../src/repack.js';
import { DeviceClient } from '../src/device.js';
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
