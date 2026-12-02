/**
 * DeviceClient — the device-facing surface: resolve (pinned MF-2 contract),
 * bundle fetch, and offline fallback to the last good resolve response.
 * Device endpoints authenticate with the per-app key header, not user identity.
 */

import { ApiError, buildUrl, parseJsonBody, type FetchLike } from './http.js';
import type { ResolveConflictBody, ResolveParams, ResolveResponse } from './types.js';

export const APP_KEY_HEADER = 'X-FloTA-App-Key';

export interface DeviceClientOptions {
  baseUrl: string;
  /** Per-app device key minted in the dashboard; authenticates this app only. */
  appKey: string;
  appSlug: string;
  fetchImpl?: FetchLike;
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

export class DeviceClient {
  private readonly baseUrl: string;
  private readonly appKey: string;
  private readonly appSlug: string;
  private readonly fetchImpl: FetchLike;
  private readonly cache = new Map<string, ResolveResponse>();

  constructor(opts: DeviceClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.appKey = opts.appKey;
    this.appSlug = opts.appSlug;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  /** The last successful resolve per channel — hydrate RN storage from this. */
  cachedResolve(channel = 'production'): ResolveResponse | undefined {
    return this.cache.get(channel);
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
      const cached = this.cache.get(channel);
      if (cached) return cached;
      throw new OfflineError(channel, err);
    }
    this.cache.set(channel, parsed);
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
    const ok = await verifyBundleIntegrity(data, response.integrity.sha256);
    if (!ok) {
      throw new Error(`bundle integrity mismatch for release ${response.release}`);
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
}
