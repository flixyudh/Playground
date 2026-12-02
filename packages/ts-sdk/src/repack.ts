/**
 * Re.Pack pure-runtime glue — a ScriptManager resolver adapter.
 *
 * Peer dependency only: @callstack/repack is never imported at runtime or
 * bundled. The adapter returns the structural shape ScriptManager resolvers
 * accept (a URL, or { url, cache }), so it plugs into
 * `ScriptManager.shared.addResolver(...)` without a build-time dependency.
 */

import { sha256Hex, verifyBundleIntegrity, IntegrityMismatchError, type DeviceClient } from './device.js';
import type { ResolveParams, ResolveResponse } from './types.js';

/** Structural subset of a Re.Pack script definition the adapter reads. */
export interface ScriptRequest {
  scriptId: string;
  caller: string;
}

/** Structural subset of a Re.Pack resolver return. */
export interface ScriptResolution {
  url: string;
  cache?: boolean;
}

export type ScriptResolver = (request: ScriptRequest) => Promise<ScriptResolution | undefined>;

export interface ResolverOptions {
  /** The mini-app's FLOTA slug; its container script resolves to `entry`. */
  remoteName: string;
  resolveParams?: Omit<ResolveParams, 'channel'>;
  channel?: string;
  /**
   * Override container-script detection. Default: the script id is the
   * remote name or Re.Pack's `app_<id>` container form.
   */
  matches?: (scriptId: string) => boolean;
  /**
   * Called with the resolve response after a successful resolve, before
   * the resolution is returned. Used by createFlota for auto lifecycle
   * events; the resolver itself stays otherwise side-effect free.
   */
  onResolved?: (response: ResolveResponse) => void;
  /**
   * Optional integrity verification (T2): when enabled, the resolver
   * fetches the container bytes and checks them against the resolve
   * response's `integrity.sha256` before handing out the URL.
   * `true` verifies and throws IntegrityMismatchError on mismatch;
   * the object form adds a fallback hook — its return value replaces the
   * resolution on mismatch (return undefined to defer to the next
   * resolver, e.g. a locally bundled fallback).
   */
  verify?: boolean | VerifyOptions;
}

export interface VerifyMismatchInfo {
  response: ResolveResponse;
  expectedSha256: string;
  actualSha256: string;
}

export interface VerifyOptions {
  /** Default true when the object form is given. */
  enabled?: boolean;
  /**
   * Fallback hook for an integrity mismatch. Return a replacement
   * resolution, or undefined to defer to the next resolver. Without a
   * hook, a mismatch throws IntegrityMismatchError — a tampered or
   * truncated bundle is never served silently.
   */
  onMismatch?: (info: VerifyMismatchInfo) => Promise<ScriptResolution | undefined> | ScriptResolution | undefined;
}

/** Pure: normalize the boolean/object verify form. */
export function normalizeVerify(verify: boolean | VerifyOptions | undefined): { enabled: boolean; onMismatch?: VerifyOptions['onMismatch'] } {
  if (verify === undefined || verify === false) return { enabled: false };
  if (verify === true) return { enabled: true };
  return { enabled: verify.enabled ?? true, onMismatch: verify.onMismatch };
}

/** Pure: default container-script detection. */
export function isContainerScript(scriptId: string, remoteName: string): boolean {
  return scriptId === remoteName || scriptId === `app_${remoteName}` || scriptId === `${remoteName}.bundle`;
}

/**
 * Build a ScriptManager resolver that answers "which version of this
 * mini-app should this device load" with FLOTA's resolve contract. Chunks
 * resolve relative to the manifest origin (the presigned bundle route), so
 * only the container script routes through here; anything else is left to
 * the next resolver by returning undefined.
 */
export function createScriptResolver(device: DeviceClient, options: ResolverOptions): ScriptResolver {
  return async (request) => {
    const matches = options.matches ?? ((scriptId: string) => isContainerScript(scriptId, options.remoteName));
    if (!matches(request.scriptId)) return undefined;
    const res = await device.resolve({ channel: options.channel, ...options.resolveParams });
    options.onResolved?.(res);
    const verify = normalizeVerify(options.verify);
    if (!verify.enabled) {
      // Presigned entries are short-lived — never cache them client-side.
      return { url: res.entry, cache: false };
    }
    const data = await device.fetchBundle(res.entry);
    if (await verifyBundleIntegrity(data, res.integrity.sha256)) {
      return { url: res.entry, cache: false };
    }
    const mismatch: VerifyMismatchInfo = {
      response: res,
      expectedSha256: res.integrity.sha256,
      actualSha256: await sha256Hex(data),
    };
    if (verify.onMismatch) return verify.onMismatch(mismatch);
    throw new IntegrityMismatchError(res, mismatch.actualSha256);
  };
}
