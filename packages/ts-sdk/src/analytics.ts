/**
 * AnalyticsReporter — batching queue for device events. Idempotent by
 * client-minted event UUID (the server dedupes on it), retries offline
 * flushes with exponential backoff, and can flush on page unload.
 */

import type { DeviceEventInput, IngestResult, WireEvent } from './types.js';

/** Pure: mint a unique client event ID. Server dedupes ingest on this. */
export function newEventId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Fallback: RFC 4122 v4 from getRandomValues (React Native / older engines).
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const b6 = bytes[6] ?? 0;
  const b8 = bytes[8] ?? 0;
  bytes[6] = (b6 & 0x0f) | 0x40;
  bytes[8] = (b8 & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex
    .slice(8, 10)
    .join('')}-${hex.slice(10, 16).join('')}`;
}

/** Pure: the wire JSON of one queued event; `id` is the client event UUID. */
export function toWireEvent(id: string, event: DeviceEventInput): WireEvent {
  return { id, ...event };
}

export interface ReporterOptions {
  /** Deliver one batch; rejects on network/server failure. */
  send: (events: WireEvent[]) => Promise<IngestResult>;
  /** Default 10s. 0 disables the timer. */
  flushIntervalMs?: number;
  /** Max events per POST. Default 20. */
  maxBatchSize?: number;
  /** Backoff retries per flush before re-queuing. Default 5. */
  maxRetries?: number;
  /** Base for exponential backoff: base * 2^attempt. Default 500ms. */
  backoffBaseMs?: number;
  /** Injectable wait (tests pass an immediate resolve). */
  delay?: (ms: number) => Promise<void>;
  /** Surfaced when a background (timer/overflow) flush exhausts retries. */
  onError?: (err: unknown) => void;
  /** Injectable unload hook (RN hosts pass their lifecycle equivalent). */
  registerUnload?: (flush: () => void) => void;
}

export class AnalyticsReporter {
  private readonly send: (events: WireEvent[]) => Promise<IngestResult>;
  private readonly maxBatchSize: number;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly onError: (err: unknown) => void;

  private queue: Array<{ id: string; event: DeviceEventInput }> = [];
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(options: ReporterOptions) {
    this.send = options.send;
    this.maxBatchSize = options.maxBatchSize ?? 20;
    this.maxRetries = options.maxRetries ?? 5;
    this.backoffBaseMs = options.backoffBaseMs ?? 500;
    this.delay = options.delay ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.onError = options.onError ?? ((err) => console.warn('[flota] analytics flush failed:', err));

    const interval = options.flushIntervalMs ?? 10_000;
    if (interval > 0) {
      // A failed background flush is surfaced through onError, never swallowed.
      this.timer = setInterval(() => {
        void this.flush().catch(this.onError);
      }, interval);
    }
    if (options.registerUnload) {
      options.registerUnload(() => {
        void this.flush().catch(this.onError);
      });
    } else if (typeof window !== 'undefined') {
      // Browser: flush before the page goes away.
      window.addEventListener('beforeunload', () => {
        void this.flush().catch(this.onError);
      });
    }
  }

  get pending(): number {
    return this.queue.length;
  }

  /** Queue one event; returns its client UUID (stable across retries). */
  track(event: DeviceEventInput): string {
    const id = newEventId();
    this.queue.push({ id, event });
    if (this.queue.length >= this.maxBatchSize) {
      void this.flush().catch(this.onError);
    }
    return id;
  }

  /**
   * Drain the queue in batches. A batch that exhausts its retries is put
   * back at the front of the queue (order preserved) and the error thrown —
   * the caller decides; the events are never dropped.
   */
  async flush(): Promise<void> {
    while (this.queue.length > 0) {
      await this.flushOnce();
    }
  }

  stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private async flushOnce(): Promise<void> {
    const batch = this.queue.splice(0, this.maxBatchSize);
    try {
      await this.send(batch.map(({ id, event }) => toWireEvent(id, event)));
      return;
    } catch (err) {
      if (this.maxRetries <= 0) {
        this.queue.unshift(...batch);
        throw err;
      }
      for (let attempt = 0; attempt < this.maxRetries; attempt++) {
        await this.delay(this.backoffBaseMs * 2 ** attempt);
        try {
          await this.send(batch.map(({ id, event }) => toWireEvent(id, event)));
          return;
        } catch {
          // Keep retrying; exhaustion falls through to re-queue below.
        }
      }
      // Re-queue only after exhaustion — never mid-retry, or the batch is
      // duplicated (sent again by the next flush while being retried here).
      this.queue.unshift(...batch);
      throw err;
    }
  }
}
