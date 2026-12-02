/**
 * createFlota — the one-line host-app setup from the spec's sdks-cli section:
 * resolve → register remote → load module → report events.
 */

import { AnalyticsReporter, type ReporterOptions } from './analytics.js';
import { DeviceClient } from './device.js';
import type { FetchLike } from './http.js';
import { createScriptResolver, type ScriptResolver } from './repack.js';
import type { DeviceEventInput, ResolveParams, ResolveResponse } from './types.js';

export interface FlotaOptions {
  serverUrl: string;
  /** Per-app device key (X-FloTA-App-Key). */
  appKey: string;
  appSlug: string;
  channel?: string;
  reporter?: Partial<Pick<ReporterOptions, 'flushIntervalMs' | 'maxBatchSize' | 'maxRetries' | 'backoffBaseMs' | 'onError'>>;
  fetchImpl?: FetchLike;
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
  return {
    device,
    reporter,
    resolve: (params) => device.resolve({ channel: opts.channel, ...params }),
    scriptResolver: createScriptResolver(device, {
      remoteName: opts.appSlug,
      channel: opts.channel,
    }),
    track: (event) => reporter.track(event),
    flush: () => reporter.flush(),
    stop: () => reporter.stop(),
  };
}
