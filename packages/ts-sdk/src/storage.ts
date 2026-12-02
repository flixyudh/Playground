/**
 * Storage adapters for persisting the DeviceClient resolve cache across
 * app restarts. The adapter shape is deliberately minimal and structural:
 * on React Native, pass `AsyncStorage` from
 * `@react-native-async-storage/async-storage` directly — it already
 * satisfies this interface, so no wrapper and no new dependency.
 *
 * Example (RN):
 * ```ts
 * import AsyncStorage from '@react-native-async-storage/async-storage';
 * const flota = createFlota({ serverUrl, appKey, appSlug, storage: AsyncStorage });
 * ```
 * The default is {@link MemoryStorageAdapter}, which keeps the pre-adapter
 * behavior (offline fallback lives only for the current process).
 */

/** Minimal key-value store; structurally satisfied by AsyncStorage. */
export interface ResolveStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** In-memory default adapter — per-process, nothing survives restart. */
export class MemoryStorageAdapter implements ResolveStorageAdapter {
  private readonly store = new Map<string, string>();

  getItem(key: string): Promise<string | null> {
    return Promise.resolve(this.store.get(key) ?? null);
  }

  setItem(key: string, value: string): Promise<void> {
    this.store.set(key, value);
    return Promise.resolve();
  }
}

/** Pure: namespaced cache key, scoped per app and channel so a shared storage never collides. */
export function resolveCacheKey(appSlug: string, channel: string): string {
  return `flota:resolve:${appSlug}:${channel}`;
}
