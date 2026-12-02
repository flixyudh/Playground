/** Rollback confirmation guard: no rollback without an explicit yes. */

import { describe, expect, it, vi } from 'vitest';
import { runRollback, runChannelAssign } from '../src/releases.js';
import { fakeClient } from './helpers.js';

const out = () => {};
const printOpts = { json: false, out };

describe('runRollback', () => {
  it('calls the API only after confirmation resolves true', async () => {
    const client = fakeClient();
    await runRollback(
      client,
      'rel-1',
      { confirm: async (id, version, channel) => {
          expect(id).toBe('rel-1');
          expect(version).toBe('1.0.0');
          expect(channel).toBe('production');
          return true;
        } },
      printOpts,
    );
    expect(client.rollback as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('rel-1');
  });

  it('never calls the API when the user declines', async () => {
    const client = fakeClient();
    await runRollback(client, 'rel-1', { confirm: async () => false }, printOpts);
    expect(client.rollback as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });
});

describe('runChannelAssign', () => {
  it('publishes a draft onto the channel after confirmation', async () => {
    const client = fakeClient({
      listReleases: vi.fn(async () => [
        { ...makeDraft('rel-new'), id: 'rel-new', release_channel: 'staging' },
        makePublished('rel-old', 'production'),
      ]),
      publish: vi.fn(async (id: string) => ({ ...makePublished(id, 'staging'), id })),
    });
    await runChannelAssign(
      client, 'acme', 'checkout', 'staging', 'rel-new',
      { confirm: async () => true },
      printOpts,
    );
    expect(client.publish as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('rel-new');
  });

  it('does nothing when the user declines', async () => {
    const client = fakeClient();
    await runChannelAssign(
      client, 'acme', 'checkout', 'production', 'rel-1',
      { confirm: async () => false },
      printOpts,
    );
    expect(client.publish as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
    expect(client.rollback as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });

  it('rejects unknown release ids', async () => {
    const client = fakeClient();
    await expect(
      runChannelAssign(client, 'acme', 'checkout', 'production', 'rel-nope', { confirm: async () => true }, printOpts),
    ).rejects.toThrow(/not in/);
  });
});

// Local fixture shims (helpers.ts makers have fixed channels/statuses).
import { makeRelease } from './helpers.js';
function makeDraft(id: string) {
  return makeRelease(id, '2.0.0', 'draft', 'staging');
}
function makePublished(id: string, channel: string) {
  return makeRelease(id, '1.1.0', 'published', channel);
}
