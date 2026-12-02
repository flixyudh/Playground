/**
 * Re.Pack pure-runtime glue — a ScriptManager resolver adapter.
 *
 * Peer dependency only: @callstack/repack is never imported at runtime or
 * bundled. The adapter returns the structural shape ScriptManager resolvers
 * accept (a URL, or { url, cache }), so it plugs into
 * `ScriptManager.shared.addResolver(...)` without a build-time dependency.
 */

import type { DeviceClient } from './device.js';
import type { ResolveParams } from './types.js';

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
    // Presigned entries are short-lived — never cache them client-side.
    return { url: res.entry, cache: false };
  };
}
