import { describe, expect, it } from 'vitest';
import { ENVIRONMENTS, groupChannelsByEnvironment, isEnvironment, laterEnvironments, promotedFromVersion } from './environments';
import type { Channel, Release } from '../api/types';

const channel = (name: string): Channel => ({ id: `ch-${name}`, app_id: 'app1', name, target_release_id: null, rollout_percentage: 100, created_at: '', updated_at: '' });
const rel = (id: string, version: string, promotedFrom: string | null = null): Release => ({
  id, app_id: 'app1', version, platform: 'ios', runtime: 'hermes', status: 'published', release_channel: 'production',
  mf_manifest_key: '', published_at: null, rolled_back_at: null, promoted_from_release_id: promotedFrom, budget_warning: null, created_by: null, created_at: '', updated_at: '',
});

describe('environment model', () => {
  it('fixes the promote order', () => {
    expect([...ENVIRONMENTS]).toEqual(['staging', 'beta', 'production']);
  });

  it('offers only later environments', () => {
    expect(laterEnvironments('staging')).toEqual(['beta', 'production']);
    expect(laterEnvironments('beta')).toEqual(['production']);
    expect(laterEnvironments('production')).toEqual([]);
  });

  it('treats custom channels as non-environments', () => {
    expect(isEnvironment('canary')).toBe(false);
    expect(laterEnvironments('canary')).toEqual([]);
  });

  it('groups channels by environment with custom channels last', () => {
    const groups = groupChannelsByEnvironment([channel('canary'), channel('production'), channel('staging')]);
    expect(groups.map((g) => [g.environment, g.channels.map((c) => c.name)])).toEqual([
      ['staging', ['staging']],
      ['beta', []],
      ['production', ['production']],
      [null, ['canary']],
    ]);
  });

  it('resolves provenance to the source release version', () => {
    const releases = [rel('r1', '0.9.0'), rel('r2', '0.9.0', 'r1')];
    expect(promotedFromVersion(releases, releases[1]!)).toBe('0.9.0');
    expect(promotedFromVersion(releases, releases[0]!)).toBeNull();
  });
});
