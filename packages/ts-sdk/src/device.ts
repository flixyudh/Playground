/**
 * DeviceClient — the device-facing surface: resolve (pinned MF-2 contract),
 * bundle fetch, and offline fallback to the last good resolve response.
 * Device endpoints authenticate with the per-app key header, not user identity.
 */

import { ApiError, buildUrl, parseJsonBody, type FetchLike } from './http.js';
import { MemoryStorageAdapter, resolveCacheKey, type ResolveStorageAdapter } from './storage.js';
import type { ResolveConflictBody, ResolveParams, ResolveResponse } from './types.js';

export const APP_KEY_HEADER = 'X-FloTA-App-Key';

export interface DeviceClientOptions {
  baseUrl: string;
  /** Per-app device key minted in the dashboard; authenticates this app only. */
  appKey: string;
  appSlug: string;
  fetchImpl?: FetchLike;
  /**
   * Persistent store for the per-channel resolve cache. Default: in-memory
   * only. Pass AsyncStorage on React Native so the offline fallback
   * survives an app restart. Storage failures surface through
   * `onStorageError` and degrade to network-only — they never fail a resolve.
   */
  storage?: ResolveStorageAdapter;
  /** Surfaced when the storage adapter fails to read or write. */
  onStorageError?: (err: unknown) => void;
}

/** Thrown when the network is down and no cached resolve response exists. */
export class OfflineError extends Error {
  readonly channel: string;
  override readonly cause: unknown;

  constructor(channel: string, cause: unknown) {
    super(`network unavailable and no cached resolve for channel "${channel}"`);
    this.name = 'OfflineError';
    this.channel = channel;
    this.cause = cause;
  }
}

/** Pure: hex SHA-256 of a buffer, for verifying `integrity.sha256`. */
export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle === undefined) {
    throw new Error('crypto.subtle is unavailable; bundle integrity cannot be verified');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Pure: case-insensitive hex comparison of a digest against `integrity.sha256`. */
export function verifyBundleIntegrity(data: ArrayBuffer, expectedSha256: string): Promise<boolean> {
  return sha256Hex(data).then((hex) => hex === expectedSha256.toLowerCase());
}

/** Thrown when fetched bytes do not match the resolve response's `integrity.sha256`. */
export class IntegrityMismatchError extends Error {
  readonly response: ResolveResponse;
  readonly actualSha256: string;

  constructor(response: ResolveResponse, actualSha256: string) {
    super(`bundle integrity mismatch for release ${response.release}`);
    this.name = 'IntegrityMismatchError';
    this.response = response;
    this.actualSha256 = actualSha256;
  }
}

/**
 * Pure: structural guard for entries read back from a storage adapter —
 * persisted data can be stale, corrupt, or from an older SDK, and must
 * never be served as a resolve response unchecked.
 */
export function isResolveResponse(value: unknown): value is ResolveResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const integrity = v.integrity as Record<string, unknown> | undefined;
  const cache = v.cache as Record<string, unknown> | undefined;
  // rollout is optional (only present during an active staged rollout);
  // a malformed one is tolerated on read-back — the server owns bucketing.
  return (
    typeof v.app === 'string' &&
    typeof v.release === 'string' &&
    typeof v.channel === 'string' &&
    typeof v.entry === 'string' &&
    typeof integrity?.sha256 === 'string' &&
    typeof cache?.maxAgeSec === 'number'
  );
}

export class DeviceClient {
  private readonly baseUrl: string;
  private readonly appKey: string;
  private readonly appSlug: string;
  private readonly fetchImpl: FetchLike;
  private readonly cache = new Map<string, ResolveResponse>();
  private readonly storage: ResolveStorageAdapter;
  private readonly onStorageError: (err: unknown) => void;

  constructor(opts: DeviceClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.appKey = opts.appKey;
    this.appSlug = opts.appSlug;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.storage = opts.storage ?? new MemoryStorageAdapter();
    this.onStorageError = opts.onStorageError ?? ((err) => console.warn('[flota] resolve cache storage failed:', err));
  }

  /** The last successful resolve per channel — hydrate RN storage from this. */
  cachedResolve(channel = 'production'): ResolveResponse | undefined {
    return this.cache.get(channel);
  }

  /**
   * Load the persisted resolve for a channel from storage into the
   * in-memory cache, so the synchronous `cachedResolve` sees it. Returns
   * the hydrated response, if any.
   */
  async hydrate(channel = 'production'): Promise<ResolveResponse | undefined> {
    const stored = await this.readStored(channel);
    if (stored) this.cache.set(channel, stored);
    return stored;
  }

  /**
   * Resolve what this device should load. Network-level failure (offline)
   * falls back to the last cached response for the channel; API errors
   * (401 unknown key, 404 resolve_miss, 409 constraint) propagate as ApiError.
   */
  async resolve(params: ResolveParams = {}): Promise<ResolveResponse> {
    const channel = params.channel ?? 'production';
    const url = buildUrl(this.baseUrl, {
      method: 'GET',
      path: '/device/v1/resolve',
      query: {
        app: this.appSlug,
        channel,
        platform: params.platform,
        runtime: params.runtime,
        hostVersion: params.hostVersion,
        deviceId: params.deviceId,
      },
    });
    let parsed: ResolveResponse;
    try {
      parsed = await this.getJson(url);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const memory = this.cache.get(channel);
      if (memory) return memory;
      // Nothing in memory (fresh process): the persisted cache is what
      // makes the offline fallback survive a restart.
      const stored = await this.readStored(channel);
      if (stored) {
        this.cache.set(channel, stored);
        return stored;
      }
      throw new OfflineError(channel, err);
    }
    this.cache.set(channel, parsed);
    await this.persist(channel, parsed);
    return parsed;
  }

  /** Fetch bundle bytes from a presigned URL (the resolve `entry`, or a chunk URL). */
  async fetchBundle(url: string): Promise<ArrayBuffer> {
    const res = await this.fetchImpl(url, { method: 'GET' });
    if (!res.ok) {
      throw new ApiError(res.status, parseJsonBody(await res.text()), `bundle fetch failed: ${res.status}`);
    }
    return res.arrayBuffer();
  }

  /**
   * Fetch a bundle by its storage key through FLOTA's presigned-fetch route
   * (`/device/v1/bundles/:key`) — used when a manifest references keys
   * instead of absolute URLs.
   */
  async fetchBundleByKey(key: string): Promise<ArrayBuffer> {
    const url = `${this.baseUrl}/device/v1/bundles/${key.replace(/^\//, '')}`;
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { [APP_KEY_HEADER]: this.appKey },
    });
    if (!res.ok) {
      throw new ApiError(res.status, parseJsonBody(await res.text()), `bundle fetch failed: ${res.status}`);
    }
    return res.arrayBuffer();
  }

  /** Verify fetched bytes against the resolve response's `integrity.sha256`. */
  async fetchVerifiedBundle(response: ResolveResponse): Promise<ArrayBuffer> {
    const data = await this.fetchBundle(response.entry);
    const actual = await sha256Hex(data);
    if (actual !== response.integrity.sha256.toLowerCase()) {
      throw new IntegrityMismatchError(response, actual);
    }
    return data;
  }

  /**
   * Extract the failed compatibility constraint from a 409 resolve response,
   * so the host can fall back to a cached version (spec: failure states).
   */
  static constraintOf(err: unknown): string | undefined {
    if (err instanceof ApiError && err.status === 409) {
      const body = err.body as ResolveConflictBody | undefined;
      if (body && typeof body === 'object' && typeof body.constraint === 'string') {
        return body.constraint;
      }
    }
    return undefined;
  }

  private async getJson(url: string): Promise<ResolveResponse> {
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { [APP_KEY_HEADER]: this.appKey, accept: 'application/json' },
    });
    const text = await res.text();
    const parsed = parseJsonBody(text);
    if (!res.ok) throw new ApiError(res.status, parsed);
    return parsed as ResolveResponse;
  }

  /** Read one channel's persisted resolve; corrupt or unreadable entries count as absent. */
  private async readStored(channel: string): Promise<ResolveResponse | undefined> {
    try {
      const raw = await this.storage.getItem(resolveCacheKey(this.appSlug, channel));
      if (raw === null) return undefined;
      const parsed = JSON.parse(raw) as unknown;
      if (isResolveResponse(parsed)) return parsed;
      this.onStorageError(new Error(`stored resolve for channel "${channel}" has an unexpected shape; ignoring`));
      return undefined;
    } catch (err) {
      // A broken cache must never break a resolve — surface and degrade.
      this.onStorageError(err);
      return undefined;
    }
  }

  private async persist(channel: string, response: ResolveResponse): Promise<void> {
    try {
      await this.storage.setItem(resolveCacheKey(this.appSlug, channel), JSON.stringify(response));
    } catch (err) {
      this.onStorageError(err);
    }
  }
}
