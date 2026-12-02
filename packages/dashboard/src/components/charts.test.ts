import { describe, expect, it } from 'vitest';
import { mapAnalyticsRows } from './charts';
import type { AggRow } from '../api/types';

function row(bucket: string, group: string, count: number): AggRow {
  return { bucket, group, count };
}

describe('mapAnalyticsRows', () => {
  it('densifies sparse rows into per-group series over the union of buckets', () => {
    const mapped = mapAnalyticsRows([
      row('2026-12-01', 'ios', 3),
      row('2026-12-02', 'ios', 5),
      row('2026-12-02', 'android', 2),
    ]);
    expect(mapped.buckets).toEqual(['2026-12-01', '2026-12-02']);
    expect(mapped.series).toEqual([
      { group: 'ios', points: [{ bucket: '2026-12-01', count: 3 }, { bucket: '2026-12-02', count: 5 }] },
      { group: 'android', points: [{ bucket: '2026-12-01', count: 0 }, { bucket: '2026-12-02', count: 2 }] },
    ]);
    expect(mapped.total).toBe(10);
  });

  it('sorts buckets even when the server returns them unordered', () => {
    const mapped = mapAnalyticsRows([row('2026-12-03', 'ios', 1), row('2026-12-01', 'ios', 2)]);
    expect(mapped.buckets).toEqual(['2026-12-01', '2026-12-03']);
    expect(mapped.series[0]?.points.map((p) => p.count)).toEqual([2, 1]);
  });

  it('returns empty series and zero total for no data', () => {
    expect(mapAnalyticsRows([])).toEqual({ buckets: [], series: [], total: 0 });
  });

  it('sums totals across groups and buckets', () => {
    const mapped = mapAnalyticsRows([row('b1', 'a', 1), row('b1', 'b', 2), row('b2', 'a', 4)]);
    expect(mapped.total).toBe(7);
  });
});
