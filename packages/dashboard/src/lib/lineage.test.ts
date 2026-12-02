import { describe, expect, it } from 'vitest';
import { buildLineage } from './lineage';
import type { Release } from '../api/types';

const rel = (id: string, version: string, channel: string, promotedFrom: string | null): Release => ({
  id,
  app_id: 'app1',
  version,
  platform: 'ios',
  runtime: 'hermes',
  status: 'published',
  release_channel: channel,
  mf_manifest_key: '',
  published_at: '2026-12-01T00:00:00Z',
  rolled_back_at: null,
  promoted_from_release_id: promotedFrom,
  budget_warning: null,
  created_by: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
});

describe('buildLineage', () => {
  it('returns null for a release with no provenance (no strip rendered)', () => {
    const native = rel('r1', '1.0.0', 'staging', null);
    expect(buildLineage([native], native)).toBeNull();
  });

  it('walks a multi-hop chain staging → beta → production oldest first', () => {
    const staging = rel('r1', '1.0.0', 'staging', null);
    const beta = rel('r2', '1.0.0', 'beta', 'r1');
    const production = rel('r3', '1.0.0', 'production', 'r2');

    const chain = buildLineage([staging, beta, production], production);
    expect(chain).not.toBeNull();
    expect(chain!.map((n) => n.release.id)).toEqual(['r1', 'r2', 'r3']);
    expect(chain!.every((n) => !n.truncated)).toBe(true);
  });

  it('marks the oldest node truncated when the promoted-from release is missing', () => {
    const beta = rel('r2', '1.0.0', 'beta', 'r1');
    const production = rel('r3', '1.0.0', 'production', 'r2');

    const chain = buildLineage([beta, production], production);
    expect(chain!.map((n) => n.release.id)).toEqual(['r2', 'r3']);
    expect(chain![0]!.truncated).toBe(true);
    expect(chain![1]!.truncated).toBe(false);
  });

  it('truncates on a single missing parent without rendering a chain', () => {
    const orphan = rel('r9', '2.0.0', 'production', 'r8');
    const chain = buildLineage([orphan], orphan);
    expect(chain).toEqual([{ release: orphan, truncated: true }]);
  });

  it('truncates on a promoted_from cycle instead of looping', () => {
    const a = rel('r1', '1.0.0', 'staging', 'r2');
    const b = rel('r2', '1.0.0', 'beta', 'r1');

    const chain = buildLineage([a, b], b);
    expect(chain!.map((n) => n.release.id)).toEqual(['r1', 'r2']);
    expect(chain![0]!.truncated).toBe(true);
  });

  it('does not mutate the input release list', () => {
    const staging = rel('r1', '1.0.0', 'staging', null);
    const production = rel('r2', '1.0.0', 'production', 'r1');
    const releases = [staging, production];
    buildLineage(releases, production);
    expect(releases).toHaveLength(2);
  });
});
