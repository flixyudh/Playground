import { describe, expect, it } from 'vitest';
import { priorReleaseOnChannel, promoteTargets, sizeDelta, totalBytes } from './release-metrics';
import type { Release } from '../api/types';

const rel = (id: string, channel: string, status: Release['status'], createdAt: string): Release => ({
  id, app_id: 'app1', version: id, platform: 'ios', runtime: 'hermes', status, release_channel: channel,
  mf_manifest_key: '', published_at: null, rolled_back_at: null, promoted_from_release_id: null, created_by: null, created_at: createdAt, updated_at: createdAt,
});

describe('promoteTargets', () => {
  it('mirrors the server gate: servable releases on a non-final environment', () => {
    expect(promoteTargets(rel('r1', 'staging', 'published', ''))).toEqual(['beta', 'production']);
    expect(promoteTargets(rel('r1', 'beta', 'published', ''))).toEqual(['production']);
    expect(promoteTargets(rel('r1', 'production', 'published', ''))).toEqual([]);
    expect(promoteTargets(rel('r1', 'staging', 'draft', ''))).toEqual([]);
    expect(promoteTargets(rel('r1', 'staging', 'rolled_back', ''))).toEqual([]);
    expect(promoteTargets(rel('r1', 'canary', 'published', ''))).toEqual([]);
  });
});

describe('priorReleaseOnChannel', () => {
  it('picks the latest earlier release on the same channel only', () => {
    const releases = [
      rel('r1', 'production', 'superseded', '2026-12-01T00:00:00Z'),
      rel('r2', 'staging', 'published', '2026-12-01T12:00:00Z'),
      rel('r3', 'production', 'published', '2026-12-02T00:00:00Z'),
    ];
    expect(priorReleaseOnChannel(releases, releases[2]!)?.id).toBe('r1');
    expect(priorReleaseOnChannel(releases, releases[0]!)).toBeNull();
  });
});

describe('sizes', () => {
  it('totals artifact bytes and diffs against the prior release', () => {
    expect(totalBytes([{ size_bytes: 100 } as never, { size_bytes: 250 } as never])).toBe(350);
    expect(sizeDelta(350, 300)).toBe(50);
    expect(sizeDelta(350, null)).toBeNull();
  });
});
