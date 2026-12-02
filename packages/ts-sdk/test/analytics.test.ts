import { describe, expect, it, vi } from 'vitest';
import { AnalyticsReporter, newEventId, toWireEvent } from '../src/analytics.js';
import type { DeviceEventInput, IngestResult, WireEvent } from '../src/types.js';

function makeReporter(overrides: {
  send?: (events: WireEvent[]) => Promise<IngestResult>;
  options?: Partial<ConstructorParameters<typeof AnalyticsReporter>[0]>;
}): { reporter: AnalyticsReporter; batches: WireEvent[][] } {
  const batches: WireEvent[][] = [];
  const send =
    overrides.send ??
    (async (events) => {
      batches.push(events);
      return { accepted: events.length, duplicates: 0 };
    });
  const reporter = new AnalyticsReporter({ send, flushIntervalMs: 0, ...overrides.options });
  return { reporter, batches };
}

const open: DeviceEventInput = { type: 'open', platform: 'ios', app_version: '1.2.0' };

describe('event identity', () => {
  it('mints unique UUIDs per event', () => {
    const a = newEventId();
    const b = newEventId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps the same UUID across retries (server-side idempotency)', async () => {
    let attempts = 0;
    const seen: WireEvent[][] = [];
    const reporter = new AnalyticsReporter({
      send: async (events) => {
        attempts++;
        seen.push(events);
        if (attempts < 3) throw new Error('network down');
        return { accepted: events.length, duplicates: 0 };
      },
      flushIntervalMs: 0,
      maxRetries: 5,
      backoffBaseMs: 1,
      delay: () => Promise.resolve(),
    });
    const id = reporter.track(open);
    await reporter.flush();
    expect(attempts).toBe(3);
    // Every attempt carries the identical client event UUID.
    const wireIds = seen.map((batch) => batch.map((e) => e['id']));
    expect(wireIds).toEqual([[id], [id], [id]]);
    expect(toWireEvent(id, open)).toMatchObject({ id, type: 'open' });
  });
});

describe('batching', () => {
  it('drains up to maxBatchSize per POST, order preserved', async () => {
    const { reporter, batches } = makeReporter({
      options: { maxBatchSize: 2, flushIntervalMs: 0 },
    });
    for (let i = 0; i < 3; i++) reporter.track({ type: 'open', app_version: String(i) });
    await reporter.flush();
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(2);
    expect(batches[1]).toHaveLength(1);
    expect(batches[0]?.map((e) => e.app_version)).toEqual(['0', '1']);
    expect(batches[1]?.map((e) => e.app_version)).toEqual(['2']);
    expect(reporter.pending).toBe(0);
  });

  it('flushes on the interval timer', async () => {
    vi.useFakeTimers();
    try {
      const { reporter, batches } = makeReporter({ options: { flushIntervalMs: 1000 } });
      reporter.track(open);
      expect(batches).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1100);
      expect(batches).toHaveLength(1);
      reporter.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('retry logic', () => {
  it('retries with exponential backoff, then delivers', async () => {
    let attempts = 0;
    const delays: number[] = [];
    const { reporter } = makeReporter({
      send: async (events) => {
        attempts++;
        if (attempts <= 2) throw new Error('offline');
        return { accepted: events.length, duplicates: 0 };
      },
      options: {
        flushIntervalMs: 0,
        maxRetries: 4,
        backoffBaseMs: 100,
        delay: (ms) => {
          delays.push(ms);
          return Promise.resolve();
        },
      },
    });
    reporter.track(open);
    await reporter.flush();
    expect(attempts).toBe(3);
    expect(delays).toEqual([100, 200]);
    expect(reporter.pending).toBe(0);
  });

  it('re-queues and throws after exhausting retries (never drops)', async () => {
    const onError = vi.fn();
    const { reporter, batches } = makeReporter({
      send: async () => {
        throw new Error('server down');
      },
      options: {
        flushIntervalMs: 0,
        maxRetries: 2,
        backoffBaseMs: 1,
        delay: () => Promise.resolve(),
        onError,
      },
    });
    reporter.track(open);
    await expect(reporter.flush()).rejects.toThrow('server down');
    expect(reporter.pending).toBe(1);
    expect(batches).toHaveLength(0);
  });

  it('surfaces background flush failures through onError, not silence', async () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      const { reporter } = makeReporter({
        send: async () => {
          throw new Error('offline');
        },
        options: {
          flushIntervalMs: 1000,
          maxRetries: 1,
          backoffBaseMs: 1,
          delay: () => Promise.resolve(),
          onError,
        },
      });
      reporter.track(open);
      await vi.advanceTimersByTimeAsync(1200);
      expect(onError).toHaveBeenCalled();
      expect(reporter.pending).toBe(1); // events preserved for a later flush
      reporter.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('flush-on-unload', () => {
  it('flushes through the injectable unload hook', async () => {
    const batches: DeviceEventInput[][] = [];
    let unload: (() => void) | undefined;
    const r = new AnalyticsReporter({
      send: async (events) => {
        batches.push(events);
        return { accepted: events.length, duplicates: 0 };
      },
      flushIntervalMs: 0,
      registerUnload: (fn) => {
        unload = fn;
      },
    });
    r.track(open);
    expect(batches).toHaveLength(0);
    unload?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(batches).toHaveLength(1);
    r.stop();
  });
});
