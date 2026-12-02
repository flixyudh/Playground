import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createFlota, type FlotaOptions } from '../src/flota.js';
import type { DeviceEventInput, ResolveResponse } from '../src/types.js';

const resolve200 = JSON.parse(
  await readFile(fileURLToPath(new URL('./fixtures/resolve-200.json', import.meta.url)), 'utf8'),
) as ResolveResponse;

type Impl = ReturnType<typeof vi.fn>;

/** Collects every event batch the reporter flushes. */
function sentEvents(impl: Impl): DeviceEventInput[] {
  return impl.mock.calls
    .map((call) => {
      const [url, init] = call as [string, RequestInit];
      return { url, init };
    })
    .filter(({ url }) => url.includes('/device/v1/events'))
    .flatMap(({ init }) => (JSON.parse(init?.body as string) as { events: DeviceEventInput[] }).events);
}

function flotaFor(impl: Impl, extraOpts: Partial<FlotaOptions> = {}): ReturnType<typeof createFlota> {
  return createFlota({
    serverUrl: 'https://api.flota.test',
    appKey: 'k',
    appSlug: 'checkout-mini',
    fetchImpl: impl as unknown as (input: string, init?: RequestInit) => Promise<Response>,
    reporter: { flushIntervalMs: 0 },
    ...extraOpts,
  });
}

describe('createFlota auto lifecycle events (T5)', () => {
  it('tracks open once on setup and download/install once per release', async () => {
    // Fresh Response per call — a Response body can only be read once.
    const impl = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(resolve200), { status: 200 })));
    const flota = flotaFor(impl);

    // Re.Pack may call the resolver more than once for one load.
    await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    await flota.flush();
    flota.stop();

    const events = sentEvents(impl);
    expect(events.map((e) => e.type).sort()).toEqual(['download', 'install', 'open']);
    for (const type of ['open', 'download', 'install']) {
      expect(events.filter((e) => e.type === type)).toHaveLength(1);
    }
    const download = events.find((e) => e.type === 'download');
    const install = events.find((e) => e.type === 'install');
    expect(download?.release_id).toBe(resolve200.release);
    expect(install?.release_id).toBe(resolve200.release);
  });

  it('fires download/install for a second release when the server serves a new one', async () => {
    const next = { ...resolve200, release: '2026.12.02-2' };
    const impl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(resolve200), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(next), { status: 200 }))
      .mockResolvedValue(new Response(JSON.stringify({ accepted: 2, duplicates: 0 }), { status: 200 }));
    const flota = flotaFor(impl);

    await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    await flota.flush();
    flota.stop();

    const events = sentEvents(impl);
    expect(events.filter((e) => e.type === 'download')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'install')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'open')).toHaveLength(1);
  });

  it('respects the opt-out per event kind', async () => {
    const impl = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(resolve200), { status: 200 })));
    const flota = flotaFor(impl, { autoEvents: { open: false, download: true, install: false } });

    await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    await flota.flush();
    flota.stop();

    expect(sentEvents(impl).map((e) => e.type)).toEqual(['download']);
  });

  it('tracks nothing automatically when every kind is opted out', async () => {
    const impl = vi.fn().mockResolvedValue(new Response(JSON.stringify(resolve200), { status: 200 }));
    const flota = flotaFor(impl, { autoEvents: { open: false, download: false, install: false } });

    await flota.scriptResolver({ scriptId: 'checkout-mini', caller: 'loadScript' });
    await flota.flush();
    flota.stop();

    expect(sentEvents(impl)).toEqual([]);
  });
});
