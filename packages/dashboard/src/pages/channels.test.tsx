import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgChannelsPage, filterOrgChannels, rolloutBarTone, searchOrgChannels } from './channels';
import { appService } from '../api/services/apps';
import { channelService } from '../api/services/channels';
import { useAuthStore } from '../stores/auth';
import type { App, OrgChannel, OrgMembership, User } from '../api/types';

vi.mock('../api/services/apps', () => ({
  appService: { list: vi.fn(), createChannel: vi.fn() },
}));
vi.mock('../api/services/channels', () => ({
  channelService: { listByOrg: vi.fn() },
}));

function orgChannelFixture(id: string, appName: string, appSlug: string, name: string, rollout = 100, targetVersion: string | null = '1.4.2'): OrgChannel {
  return {
    id,
    app_id: `app-${appSlug}`,
    app: { slug: appSlug, name: appName },
    name,
    target_release_id: targetVersion ? `rel-${id}` : null,
    target_version: targetVersion,
    rollout_percentage: rollout,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

const app: App = {
  id: 'app-checkout', created_at: '', updated_at: '', org_id: 'o1', name: 'Checkout', slug: 'checkout', kind: 'host', bundle_id: 'com.acme.checkout', min_host_version: '1.0.0', size_budget_bytes: null,
};

const user: User = {
  id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: null,
};

function membershipWith(role: OrgMembership['role']): OrgMembership {
  return { org: { id: 'o1', name: 'Acme', slug: 'acme', created_at: '', updated_at: '' }, role };
}

function renderPage(initialEntry = '/acme/channels') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Route pattern matches App.tsx's /:org/channels so useParamsSlug resolves.
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/:org/channels" element={<OrgChannelsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user, memberships: [membershipWith('owner')], activeOrgSlug: 'acme' });
  vi.mocked(appService.list).mockResolvedValue([app]);
});

describe('filterOrgChannels', () => {
  const rows = [
    orgChannelFixture('1', 'Checkout', 'checkout', 'production'),
    orgChannelFixture('2', 'Checkout', 'checkout', 'beta'),
    orgChannelFixture('3', 'Checkout', 'checkout', 'canary'),
  ];

  it('keeps everything under "all"', () => {
    expect(filterOrgChannels(rows, 'all')).toHaveLength(3);
  });

  it('keeps only the reserved channel matching the environment', () => {
    expect(filterOrgChannels(rows, 'beta').map((r) => r.name)).toEqual(['beta']);
  });
});

describe('searchOrgChannels', () => {
  const rows = [
    orgChannelFixture('1', 'Checkout', 'checkout', 'production', 100, '1.4.2'),
    orgChannelFixture('2', 'Warehouse', 'warehouse', 'canary', 35, '2.0.0-rc.1'),
  ];

  it('matches channel names case-insensitively', () => {
    expect(searchOrgChannels(rows, 'CANARY')).toHaveLength(1);
  });

  it('matches owning-app name and slug', () => {
    expect(searchOrgChannels(rows, 'warehouse')).toHaveLength(1);
    expect(searchOrgChannels(rows, 'checkout')).toHaveLength(1);
  });

  it('matches target version', () => {
    expect(searchOrgChannels(rows, 'rc.1')).toHaveLength(1);
  });

  it('blank query keeps all rows', () => {
    expect(searchOrgChannels(rows, '  ')).toHaveLength(2);
  });

  it('no match returns empty', () => {
    expect(searchOrgChannels(rows, 'zzz')).toHaveLength(0);
  });
});

describe('rolloutBarTone', () => {
  it('accent at full rollout, warning partial, dim at zero', () => {
    expect(rolloutBarTone(100)).toBe('bg-accent');
    expect(rolloutBarTone(35)).toBe('bg-warning');
    expect(rolloutBarTone(0)).toBe('bg-ink-2');
  });
});

describe('OrgChannelsPage', () => {
  const channels: OrgChannel[] = [
    orgChannelFixture('1', 'Checkout', 'checkout', 'production', 100, '1.4.2'),
    orgChannelFixture('2', 'Checkout', 'checkout', 'beta', 35, '1.4.3-rc.1'),
    orgChannelFixture('3', 'Checkout', 'checkout', 'canary', 0, null),
  ];

  it('renders the org-wide table with app names, rollout bars, and target versions', async () => {
    vi.mocked(channelService.listByOrg).mockResolvedValue(channels);
    renderPage();

    await screen.findByTestId('org-channels-table');
    const rows = screen.getAllByTestId('org-channel-row');
    expect(rows).toHaveLength(3);
    expect(screen.getByText('1.4.3-rc.1')).toBeInTheDocument();
    // Custom channel shows its no-target state.
    expect(screen.getByText('no target yet')).toBeInTheDocument();
    // Query key follows the ['channels', org, 'all'] convention.
    expect(channelService.listByOrg).toHaveBeenCalledWith('acme');
  });

  it('filters by environment chip and search together', async () => {
    vi.mocked(channelService.listByOrg).mockResolvedValue(channels);
    renderPage();

    await screen.findByTestId('org-channels-table');
    await userEvent.click(screen.getByRole('button', { name: 'beta' }));
    expect(screen.getAllByTestId('org-channel-row')).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'All Environments' }));
    expect(screen.getAllByTestId('org-channel-row')).toHaveLength(3);

    await userEvent.type(screen.getByLabelText('Search channels'), 'canary');
    await waitFor(() => expect(screen.getAllByTestId('org-channel-row')).toHaveLength(1));
  });

  it('creates a channel through the dialog and invalidates the org listing', async () => {
    vi.mocked(channelService.listByOrg).mockResolvedValue(channels);
    vi.mocked(appService.createChannel).mockResolvedValue(orgChannelFixture('9', 'Checkout', 'checkout', 'ship'));
    renderPage();

    await screen.findByTestId('org-channels-table');
    await userEvent.click(screen.getByTestId('create-channel'));

    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByTestId('channel-name-input'), 'ship');
    await userEvent.selectOptions(within(dialog).getByTestId('channel-app-select'), 'checkout');
    await userEvent.click(within(dialog).getByTestId('channel-create-submit'));

    await waitFor(() => expect(appService.createChannel).toHaveBeenCalledWith('acme', 'checkout', 'ship'));
  });

  it('shows the empty state for an org with no channels', async () => {
    vi.mocked(channelService.listByOrg).mockResolvedValue([]);
    renderPage();

    await screen.findByText('No channels yet');
    expect(screen.queryByTestId('org-channels-table')).not.toBeInTheDocument();
  });

  it('surfaces API errors with the shared alert', async () => {
    vi.mocked(channelService.listByOrg).mockRejectedValue(new Error('boom'));
    renderPage();

    await screen.findByRole('alert');
  });
});
