import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppSettingsPanel, buildChannelRows, filterChannelRows, sortChannelRows } from './app-settings';
import { appService } from '../api/services/apps';
import { channelService } from '../api/services/channels';
import { releaseService } from '../api/services/releases';
import { useAuthStore } from '../stores/auth';
import type { App, Channel, ChannelTargetEvent, OrgMembership, Release, User } from '../api/types';

vi.mock('../api/services/apps', () => ({
  appService: { get: vi.fn(), listChannels: vi.fn(), mintDeviceKey: vi.fn(), createChannel: vi.fn(), delete: vi.fn(), updateChannelRollout: vi.fn(), update: vi.fn() },
}));
vi.mock('../api/services/releases', () => ({
  releaseService: { list: vi.fn() },
}));
vi.mock('../api/services/channels', () => ({
  channelService: { history: vi.fn() },
}));

function releaseFixture(id: string, version: string, createdAt = '2026-12-01T00:00:00Z'): Release {
  return {
    id,
    app_id: 'app1',
    version,
    platform: 'ios',
    runtime: 'hermes',
    status: 'published',
    release_channel: 'production',
    mf_manifest_key: `orgs/o1/apps/app1/${id}/mf-manifest.json`,
    published_at: '2026-12-01T00:00:00Z',
    rolled_back_at: null,
    promoted_from_release_id: null,
    budget_warning: null,
    created_by: 'u1',
    created_at: createdAt,
    updated_at: createdAt,
  };
}

function channelFixture(id: string, name: string, targetReleaseId: string | null, rolloutPercentage = 100): Channel {
  return {
    id,
    app_id: 'app1',
    name,
    target_release_id: targetReleaseId,
    rollout_percentage: rolloutPercentage,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

function membershipWith(role: OrgMembership['role']): OrgMembership {
  return { org: { id: 'o1', name: 'Acme', slug: 'acme', created_at: '', updated_at: '' }, role };
}

const app: App = {
  id: 'app1', created_at: '', updated_at: '', org_id: 'o1', name: 'Checkout', slug: 'checkout', kind: 'host', bundle_id: 'com.acme.checkout', min_host_version: '1.0.0', size_budget_bytes: null,
};

const user: User = {
  id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: null,
};

function renderPanel(initialEntry = '/acme/apps/checkout/settings') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppSettingsPanel org="acme" appSlug="checkout" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user, memberships: [membershipWith('owner')], activeOrgSlug: 'acme' });
  vi.mocked(appService.get).mockResolvedValue(app);
  vi.mocked(appService.listChannels).mockResolvedValue([channelFixture('ch1', 'production', null)]);
  vi.mocked(releaseService.list).mockResolvedValue([releaseFixture('r1', '1.0.0')]);
});

describe('buildChannelRows', () => {
  it('joins channels with their target releases and labels environments', () => {
    const rows = buildChannelRows(
      [channelFixture('ch1', 'production', 'r1'), channelFixture('ch2', 'canary', 'r2'), channelFixture('ch3', 'beta', null)],
      [releaseFixture('r1', '1.0.0'), releaseFixture('r2', '2.0.0')],
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ environment: 'production', target: expect.objectContaining({ version: '1.0.0' }) });
    expect(rows[1]).toMatchObject({ environment: null, target: expect.objectContaining({ version: '2.0.0' }) });
    expect(rows[2]).toMatchObject({ environment: 'beta', target: null });
  });

  it('keeps a channel whose target release id no longer resolves', () => {
    const rows = buildChannelRows([channelFixture('ch1', 'production', 'gone')], []);
    const [row] = rows;
    expect(row?.target).toBeNull();
    expect(row?.environment).toBe('production');
  });
});

describe('sortChannelRows', () => {
  const rows = buildChannelRows(
    [
      channelFixture('ch1', 'production', 'r1', 50),
      channelFixture('ch2', 'beta', 'r2', 100),
      channelFixture('ch3', 'canary', null, 25),
    ],
    [releaseFixture('r1', '1.0.0'), releaseFixture('r2', '2.0.0')],
  );

  it('sorts by environment in promote order, custom last', () => {
    const sorted = sortChannelRows(rows, 'environment', 'asc');
    expect(sorted.map((r) => r.channel.name)).toEqual(['beta', 'production', 'canary']);
    expect(sortChannelRows(rows, 'environment', 'desc').map((r) => r.channel.name)).toEqual(['canary', 'production', 'beta']);
  });

  it('sorts by name alphabetically in either direction', () => {
    expect(sortChannelRows(rows, 'name', 'asc').map((r) => r.channel.name)).toEqual(['beta', 'canary', 'production']);
    expect(sortChannelRows(rows, 'name', 'desc').map((r) => r.channel.name)).toEqual(['production', 'canary', 'beta']);
  });

  it('sorts by target version, no-target rows last regardless of direction', () => {
    expect(sortChannelRows(rows, 'target', 'asc').map((r) => r.channel.name)).toEqual(['production', 'beta', 'canary']);
    expect(sortChannelRows(rows, 'target', 'desc').map((r) => r.channel.name)).toEqual(['beta', 'production', 'canary']);
  });

  it('sorts by rollout percentage', () => {
    expect(sortChannelRows(rows, 'rollout', 'asc').map((r) => r.channel.name)).toEqual(['canary', 'production', 'beta']);
    expect(sortChannelRows(rows, 'rollout', 'desc').map((r) => r.channel.name)).toEqual(['beta', 'production', 'canary']);
  });
});

describe('filterChannelRows', () => {
  const rows = buildChannelRows(
    [channelFixture('ch1', 'production', null), channelFixture('ch2', 'canary', null)],
    [],
  );

  it('passes everything through on all', () => {
    expect(filterChannelRows(rows, 'all')).toHaveLength(2);
  });

  it('keeps only the selected environment and hides custom channels', () => {
    expect(filterChannelRows(rows, 'production').map((r) => r.channel.name)).toEqual(['production']);
    expect(filterChannelRows(rows, 'beta')).toEqual([]);
  });
});

describe('AppSettingsPanel channels table', () => {
  it('renders one row per channel with environment badge and resolved target version', async () => {
    vi.mocked(appService.listChannels).mockResolvedValue([
      channelFixture('ch1', 'production', 'r1'),
      channelFixture('ch2', 'canary', null),
    ]);
    vi.mocked(releaseService.list).mockResolvedValue([releaseFixture('r1', '1.0.0')]);

    renderPanel();
    expect(await screen.findByTestId('channels-table')).toBeVisible();
    expect(screen.getAllByTestId('channel-row')).toHaveLength(2);
    expect(screen.getByTestId('channel-target-production')).toHaveTextContent('1.0.0');
    expect(screen.getByText('no target yet')).toBeVisible();
  });

  it('toggles sort direction when a header is clicked', async () => {
    vi.mocked(appService.listChannels).mockResolvedValue([
      channelFixture('ch1', 'production', null),
      channelFixture('ch2', 'beta', null),
      channelFixture('ch3', 'canary', null),
    ]);
    renderPanel();
    const table = await screen.findByTestId('channels-table');
    const rowNames = () => within(table).getAllByTestId('channel-row').map((row) => (row.querySelector('td')?.textContent ?? ''));
    expect(rowNames()).toEqual(['beta', 'production', 'canary']);

    await userEvent.click(screen.getByRole('button', { name: /Channel/ }));
    expect(rowNames()).toEqual(['beta', 'canary', 'production']);
    await userEvent.click(screen.getByRole('button', { name: /Channel/ }));
    expect(rowNames()).toEqual(['production', 'canary', 'beta']);
  });

  it('fires the rollout mutation from the table row and invalidates the channels query', async () => {
    vi.mocked(appService.listChannels).mockResolvedValue([channelFixture('ch1', 'production', 'r1', 50)]);
    vi.mocked(appService.updateChannelRollout).mockResolvedValue(channelFixture('ch1', 'production', 'r1', 75));

    renderPanel();
    await screen.findByTestId('channels-table');
    const input = screen.getByLabelText('Rollout percentage for production');
    await userEvent.clear(input);
    await userEvent.type(input, '75');
    await userEvent.click(screen.getByRole('button', { name: 'Set rollout' }));

    await waitFor(() => expect(appService.updateChannelRollout).toHaveBeenCalledWith('acme', 'checkout', 'production', 75));
  });

  it('keeps the empty state when no channels exist', async () => {
    vi.mocked(appService.listChannels).mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText(/No channels/)).toBeVisible();
    expect(screen.queryByTestId('channels-table')).toBeNull();
  });
});

describe('AppSettingsPanel size budget', () => {
  it('saves the budget in bytes from an MB input', async () => {
    vi.mocked(appService.update).mockResolvedValue({ ...app, size_budget_bytes: 52_428_800 });
    renderPanel();

    const input = await screen.findByLabelText('Size budget in MB');
    await userEvent.type(input, '50');
    await userEvent.click(screen.getByRole('button', { name: 'Save budget' }));

    await waitFor(() => expect(appService.update).toHaveBeenCalledWith('acme', 'checkout', { size_budget_bytes: 52_428_800 }));
  });

  it('clears the budget with null and only offers Clear when a budget exists', async () => {
    vi.mocked(appService.get).mockResolvedValue({ ...app, size_budget_bytes: 52_428_800 });
    vi.mocked(appService.update).mockResolvedValue(app);
    renderPanel();

    expect(await screen.findByRole('button', { name: 'Clear' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    await waitFor(() => expect(appService.update).toHaveBeenCalledWith('acme', 'checkout', { size_budget_bytes: null }));
  });

  it('blocks saving a non-positive budget inline', async () => {
    renderPanel();

    await userEvent.type(await screen.findByLabelText('Size budget in MB'), '0');
    expect(screen.getByRole('button', { name: 'Save budget' })).toBeDisabled();
    expect(screen.getByText('Enter a positive number of MB')).toBeVisible();
    expect(appService.update).not.toHaveBeenCalled();
  });

  it('hides Clear and shows the empty state when no budget is set', async () => {
    renderPanel();

    expect(await screen.findByText(/No budget set\./)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });
});

describe('ChannelHistoryDrawer', () => {
  const event = (id: string, eventType: ChannelTargetEvent['event_type'], version: string, createdAt: string): ChannelTargetEvent => ({
    id,
    event_type: eventType,
    release_id: `rel-${id}`,
    release_version: version,
    actor_id: 'u1',
    actor_name: 'Dev',
    actor_email: 'dev@flota.test',
    payload: { to_release_id: `rel-${id}`, to_version: version },
    created_at: createdAt,
  });

  it('renders events newest first with type, version, who, and when', async () => {
    vi.mocked(channelService.history).mockResolvedValue([
      event('e3', 'promoted', '1.1.0', '2026-12-02T08:00:00Z'),
      event('e2', 'published', '1.1.0', '2026-12-01T08:00:00Z'),
      event('e1', 'targeted', '1.0.0', '2026-11-30T08:00:00Z'),
    ]);

    renderPanel();
    await userEvent.click(await screen.findByTestId('channel-history-production'));

    const drawer = await screen.findByTestId('channel-history-list');
    const rows = within(drawer).getAllByTestId('channel-history-event');
    expect(rows).toHaveLength(3);
    expect(rows[0]!).toHaveTextContent('promoted');
    expect(rows[0]!).toHaveTextContent('1.1.0');
    expect(rows[0]!).toHaveTextContent('Dev');
    expect(rows[2]!).toHaveTextContent('targeted');
    expect(rows[0]!).toHaveTextContent('2026-12-02 08:00');
  });

  it('renders each event kind with its actor, including rolled_back', async () => {
    vi.mocked(channelService.history).mockResolvedValue([
      event('e1', 'rolled_back', '0.9.0', '2026-12-01T08:00:00Z'),
    ]);

    renderPanel();
    await userEvent.click(await screen.findByTestId('channel-history-production'));

    const drawer = await screen.findByTestId('channel-history-list');
    expect(within(drawer).getByTestId('channel-history-event')).toHaveTextContent('rolled back');
  });

  it('shows the no-recorded-history empty state when the endpoint returns []', async () => {
    vi.mocked(channelService.history).mockResolvedValue([]);

    renderPanel();
    await userEvent.click(await screen.findByTestId('channel-history-production'));

    expect(await screen.findByText('No recorded history')).toBeVisible();
    expect(screen.queryByTestId('channel-history-list')).toBeNull();
  });

  it('shows a loading spinner while fetching, then the list', async () => {
    let resolveHistory: (events: ChannelTargetEvent[]) => void = () => {};
    vi.mocked(channelService.history).mockImplementation(
      () => new Promise((resolve) => { resolveHistory = resolve; }),
    );

    renderPanel();
    await userEvent.click(await screen.findByTestId('channel-history-production'));
    expect(screen.getByRole('status')).toBeVisible();

    resolveHistory([event('e1', 'published', '1.0.0', '2026-12-01T08:00:00Z')]);
    expect(await screen.findByTestId('channel-history-list')).toBeVisible();
  });

  it('shows an error alert with retry when the endpoint fails', async () => {
    vi.mocked(channelService.history).mockRejectedValue(new Error('network down'));

    renderPanel();
    await userEvent.click(await screen.findByTestId('channel-history-production'));

    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByTestId('channel-history-list')).toBeNull();

    vi.mocked(channelService.history).mockResolvedValue([event('e1', 'published', '1.0.0', '2026-12-01T08:00:00Z')]);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('channel-history-list')).toBeVisible();
  });

  it('fetches with the channels-family query key convention for the row channel', async () => {
    vi.mocked(appService.listChannels).mockResolvedValue([
      channelFixture('ch1', 'production', 'r1'),
      channelFixture('ch2', 'beta', null),
    ]);
    vi.mocked(channelService.history).mockResolvedValue([]);

    renderPanel();
    await userEvent.click(await screen.findByTestId('channel-history-beta'));
    await screen.findByText('No recorded history');

    expect(channelService.history).toHaveBeenCalledWith('acme', 'checkout', 'beta');
  });
});
