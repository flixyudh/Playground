/**
 * createFlota — the one-line host-app setup from the spec's sdks-cli section:
 * resolve → register remote → load module → report events.
 *
 * Lifecycle events (T5) are automatic and opt-outable: `open` fires once at
 * setup; `download` and `install` fire once per release inside the resolver
 * flow (deduped by release id, so Re.Pack calling the resolver twice for the
 * same load never double-reports).
 */

import { AnalyticsReporter, type ReporterOptions } from './analytics.js';
import { DeviceClient } from './device.js';
import type { EventType } from './types.js';
import type { FetchLike } from './http.js';
import { createScriptResolver, type ScriptResolver, type VerifyOptions } from './repack.js';
import type { ResolveStorageAdapter } from './storage.js';
import type { DeviceEventInput, ResolveParams, ResolveResponse } from './types.js';

export interface AutoEventsOptions {
  /** Track `open` once when createFlota runs. Default true. */
  open?: boolean;
  /** Track `download` when the resolver first resolves a release. Default true. */
  download?: boolean;
  /** Track `install` after `download` for the same release load. Default true. */
  install?: boolean;
}

export interface FlotaOptions {
  serverUrl: string;
  /** Per-app device key (X-FloTA-App-Key). */
  appKey: string;
  appSlug: string;
  channel?: string;
  reporter?: Partial<Pick<ReporterOptions, 'flushIntervalMs' | 'maxBatchSize' | 'maxRetries' | 'backoffBaseMs' | 'onError'>>;
  fetchImpl?: FetchLike;
  /** Persistent resolve cache — pass AsyncStorage on React Native (see storage.ts). */
  storage?: ResolveStorageAdapter;
  /** Surfaced when the resolve-cache storage adapter fails. */
  onStorageError?: (err: unknown) => void;
  /** Optional integrity verification of the container script in the resolver (see repack.ts). */
  verify?: boolean | VerifyOptions;
  /** Auto lifecycle events; every event can be opted out individually. */
  autoEvents?: AutoEventsOptions;
}

export interface FlotaRuntime {
  device: DeviceClient;
  reporter: AnalyticsReporter;
  resolve(params?: ResolveParams): Promise<ResolveResponse>;
  /** Pass to `ScriptManager.shared.addResolver(...)` (peer dep @callstack/repack). */
  scriptResolver: ScriptResolver;
  /** Queue an analytics event; flushed on interval / overflow / unload. */
  track(event: DeviceEventInput): string;
  flush(): Promise<void>;
  /** Stop the flush timer (call on app background/unmount). */
  stop(): void;
}

export function createFlota(opts: FlotaOptions): FlotaRuntime {
  const doFetch: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const device = new DeviceClient({
    baseUrl: opts.serverUrl,
    appKey: opts.appKey,
    appSlug: opts.appSlug,
    fetchImpl: opts.fetchImpl,
    storage: opts.storage,
    onStorageError: opts.onStorageError,
  });
  const reporter = new AnalyticsReporter({
    send: (events) => {
      const url = `${opts.serverUrl.replace(/\/$/, '')}/device/v1/events`;
      return doFetch(url, {
        method: 'POST',
        headers: {
          'X-FloTA-App-Key': opts.appKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ events }),
      }).then(async (res) => {
        if (!res.ok) {
          throw new Error(`event ingest failed: ${res.status}`);
        }
        return (await res.json()) as { accepted: number; duplicates: number };
      });
    },
    ...opts.reporter,
  });
  const autoEvents = { open: true, download: true, install: true, ...opts.autoEvents };
  if (autoEvents.open) reporter.track({ type: 'open' });
  const loadedReleases = new Set<string>();
  const onResolved = (response: ResolveResponse): void => {
    // One download/install pair per release load, not per resolver call.
    if (loadedReleases.has(response.release)) return;
    loadedReleases.add(response.release);
    const track = (type: EventType): void => {
      reporter.track({ type, release_id: response.release });
    };
    if (autoEvents.download) track('download');
    if (autoEvents.install) track('install');
  };
  return {
    device,
    reporter,
    resolve: (params) => device.resolve({ channel: opts.channel, ...params }),
    scriptResolver: createScriptResolver(device, {
      remoteName: opts.appSlug,
      channel: opts.channel,
      verify: opts.verify,
      onResolved,
    }),
    track: (event) => reporter.track(event),
    flush: () => reporter.flush(),
    stop: () => reporter.stop(),
  };
}
