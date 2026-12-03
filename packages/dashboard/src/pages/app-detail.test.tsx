import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDetailPage, ReleasesPanel, ReleaseDetailPage } from './app-detail';
import { releaseService } from '../api/services/releases';
import { appService } from '../api/services/apps';
import { useAuthStore } from '../stores/auth';
import type { Channel, OrgMembership, Release, ReleaseWithArtifacts, User } from '../api/types';

vi.mock('../api/services/releases', () => ({
  releaseService: {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    completeUpload: vi.fn(),
    publish: vi.fn(),
    rollback: vi.fn(),
    promote: vi.fn(),
    delete: vi.fn(),
  },
  uploadArtifact: vi.fn(),
}));
vi.mock('../api/services/apps', () => ({
  appService: { get: vi.fn(), listChannels: vi.fn() },
}));

function release(
  id: string,
  status: Release['status'],
  version = '1.0.0',
  opts: { channel?: string; promotedFrom?: string | null; createdAt?: string } = {},
): Release {
  return {
    id,
    app_id: 'app1',
    version,
    platform: 'ios',
    runtime: 'hermes',
    status,
    release_channel: opts.channel ?? 'production',
    mf_manifest_key: `orgs/o1/apps/app1/${id}/mf-manifest.json`,
    published_at: status === 'draft' ? null : '2026-12-01T00:00:00Z',
    rolled_back_at: null,
    promoted_from_release_id: opts.promotedFrom ?? null,
    budget_warning: null,
    created_by: 'u1',
    created_at: opts.createdAt ?? '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

const channel: Channel = {
  id: 'ch1',
  app_id: 'app1',
  name: 'production',
  target_release_id: null,
  rollout_percentage: 100,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const app = {
  id: 'app1', created_at: '', updated_at: '', org_id: 'o1', name: 'Checkout', slug: 'checkout', kind: 'host' as const, bundle_id: 'com.acme.checkout', min_host_version: '1.0.0', size_budget_bytes: null,
};

function membershipWith(role: OrgMembership['role']): OrgMembership {
  return { org: { id: 'o1', name: 'Acme', slug: 'acme', created_at: '', updated_at: '' }, role };
}

const user: User = {
  id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: null,
};

function renderWith(ui: React.ReactElement, initialEntry = '/acme/apps/checkout') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/:org/apps/:app" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderPanel(env?: 'staging' | 'beta' | 'production') {
  return renderWith(<ReleasesPanel org="acme" appSlug="checkout" env={env} />, env ? `/acme/apps/checkout?env=${env}` : '/acme/apps/checkout');
}

function renderPage(tab: 'releases' | 'analytics' | 'devices' | 'settings', initialEntry = '/acme/apps/checkout') {
  return renderWith(<AppDetailPage tab={tab} />, initialEntry);
}

// Release detail became a route (release-detail design). Render it at its
// real path so params resolve, mirroring the App.tsx wiring.
function renderDetailPage(releaseId: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/acme/apps/checkout/releases/${releaseId}`]}>
        <Routes>
          <Route path="/:org/apps/:app/releases/:releaseId" element={<ReleaseDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user, memberships: [membershipWith('owner')], activeOrgSlug: 'acme' });
  vi.mocked(appService.get).mockResolvedValue(app);
  vi.mocked(appService.listChannels).mockResolvedValue([channel]);
});

describe('ReleasesPanel lifecycle', () => {
  it('shows a draft row with publish/delete actions for an owner and publishes with confirmation', async () => {
    vi.mocked(releaseService.list).mockResolvedValueOnce([release('r1', 'draft')]);
    vi.mocked(releaseService.publish).mockResolvedValueOnce(release('r1', 'published'));

    renderPanel();
    expect(await screen.findByText('1.0.0')).toBeVisible();
    expect(screen.getByTestId('release-row')).toHaveTextContent('draft');

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(screen.getByText(/channel/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm publish' }));
    await waitFor(() => expect(releaseService.publish).toHaveBeenCalledWith('r1'));
  });

  it('rolls a published channel target back after confirmation', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([release('r1', 'published')]);
    vi.mocked(appService.listChannels).mockResolvedValue([{ ...channel, target_release_id: 'r1' }]);
    vi.mocked(releaseService.rollback).mockResolvedValueOnce(release('r1', 'rolled_back'));

    renderPanel();
    const rollbackButtons = await screen.findAllByRole('button', { name: 'Roll back' });
    await userEvent.click(rollbackButtons[0]!);
    await userEvent.click(screen.getByRole('button', { name: 'Confirm rollback' }));
    await waitFor(() => expect(releaseService.rollback).toHaveBeenCalledWith('r1'));
  });

  it('shows publish and lifecycle actions to members (open permissions)', async () => {
    useAuthStore.setState({ user, memberships: [membershipWith('member')], activeOrgSlug: 'acme' });
    vi.mocked(releaseService.list).mockResolvedValue([release('r1', 'draft'), release('r2', 'published', '0.9.0')]);
    vi.mocked(appService.listChannels).mockResolvedValue([{ ...channel, target_release_id: 'r2' }]);

    renderPanel();
    expect(await screen.findByText('1.0.0')).toBeVisible();
    // every org member can draft, publish, roll back, and delete
    expect(screen.getByRole('button', { name: 'Upload release' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Roll back' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeVisible();
  });
});

describe('Environment filtering', () => {
  const staged = release('r1', 'published', '0.9.0', { channel: 'staging', createdAt: '2026-11-30T00:00:00Z' });
  const prod = release('r2', 'published', '1.0.0', { createdAt: '2026-12-01T00:00:00Z' });

  it('renders All, staging, beta, production tabs on app detail', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([]);
    renderPage('releases');
    expect(await screen.findByRole('tab', { name: 'All' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'staging' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'beta' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'production' })).toBeVisible();
  });

  it('filters the release table to the selected environment', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([staged, prod]);
    renderPanel('staging');
    expect(await screen.findByText('0.9.0')).toBeVisible();
    expect(screen.getAllByTestId('release-row')).toHaveLength(1);
    expect(screen.queryByText('1.0.0')).toBeNull();
  });

  it('shows an empty state for an environment with no releases', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([prod]);
    renderPanel('beta');
    expect(await screen.findByText('No releases on beta')).toBeVisible();
  });

  it('the environment switcher drives the ?env= search param', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([staged, prod]);
    renderPage('releases');
    await userEvent.click(await screen.findByRole('tab', { name: 'staging' }));
    expect(await screen.findByText('0.9.0')).toBeVisible();
    expect(screen.queryByText('1.0.0')).toBeNull();
  });
});

describe('Promote', () => {
  it('promotes a published staging release to beta after confirmation', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([
      release('r1', 'published', '0.9.0', { channel: 'staging', createdAt: '2026-11-30T00:00:00Z' }),
    ]);
    vi.mocked(releaseService.promote).mockResolvedValueOnce(
      release('r3', 'published', '0.9.0', { channel: 'beta', promotedFrom: 'r1' }),
    );

    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Promote' }));
    expect(screen.getByText(/from/)).toBeVisible(); // confirm dialog names source and target
    await userEvent.click(screen.getByRole('button', { name: 'Confirm promote' }));
    await waitFor(() => expect(releaseService.promote).toHaveBeenCalledWith('acme', 'checkout', 'r1', 'beta'));
  });

  it('offers every later environment from staging', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([
      release('r1', 'published', '0.9.0', { channel: 'staging' }),
    ]);
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Promote' }));
    const select = screen.getByLabelText(/Target environment/i) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['beta', 'production']);
  });

  it('blocks promotion for drafts and for production (no later environment)', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([
      release('r1', 'draft', '1.1.0', { channel: 'staging', createdAt: '2026-12-02T00:00:00Z' }),
      release('r2', 'published', '1.0.0', { createdAt: '2026-12-01T00:00:00Z' }),
    ]);
    renderPanel();
    const buttons = await screen.findAllByRole('button', { name: 'Promote' });
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b).toBeDisabled();
  });

  it('does not render a Promote action for custom channels', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([
      release('r1', 'published', '1.0.0', { channel: 'canary' }),
    ]);
    renderPanel();
    expect(await screen.findByText('1.0.0')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Promote' })).toBeNull();
  });

  it('shows promoted-from provenance on the promoted row', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([
      release('r1', 'superseded', '0.9.0', { channel: 'staging', createdAt: '2026-11-30T00:00:00Z' }),
      release('r3', 'published', '0.9.0', { channel: 'beta', promotedFrom: 'r1' }),
    ]);
    renderPanel('beta');
    expect(await screen.findByTestId('promoted-from')).toHaveTextContent('promoted from 0.9.0');
  });
});

describe('Release detail panel', () => {
  const prior = release('r1', 'superseded', '1.0.0', { createdAt: '2026-11-30T00:00:00Z' });
  const current = release('r2', 'published', '1.1.0', { createdAt: '2026-12-01T00:00:00Z' });

  const detail = (rel: Release, sizes: number[]): ReleaseWithArtifacts => ({
    release: rel,
    artifacts: sizes.map((size_bytes, i) => ({
      id: `a${rel.id}-${i}`, release_id: rel.id, s3_key: `orgs/o1/apps/app1/${rel.id}/file${i}.bundle`, sha256: `deadbeef${i}`, size_bytes, kind: i === 0 ? ('manifest' as const) : ('container' as const), created_at: '', updated_at: '',
    })),
  });

  it('lists artifacts with sha256, size, and kind, and shows the size delta vs the prior release', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([prior, current]);
    vi.mocked(releaseService.get).mockImplementation(async (id) =>
      id === 'r2' ? detail(current, [100, 900]) : detail(prior, [100, 600]),
    );

    renderDetailPage('r2');

    expect(await screen.findByText('file1.bundle')).toBeVisible();
    expect(screen.getByText('deadbeef0')).toBeVisible();
    expect(screen.getByText('900 B')).toBeVisible();
    expect(screen.getByText('container')).toBeVisible();
    // The delta needs the prior release's detail fetch, which resolves after
    // the artifact list — await it rather than querying synchronously.
    expect(await screen.findByTestId('size-delta')).toHaveTextContent('+300 B vs 1.0.0');
  });

  it('shows provenance in the detail page for a promoted release', async () => {
    const promoted = release('r3', 'published', '0.9.0', { channel: 'beta', promotedFrom: 'r1' });
    vi.mocked(releaseService.list).mockResolvedValue([prior, promoted]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(promoted, [50]));

    renderDetailPage('r3');
    expect(await screen.findByTestId('detail-provenance')).toHaveTextContent('Promoted from 1.0.0');
  });

  it('renders the full multi-hop lineage strip in promotion order with environment badges', async () => {
    const staging = release('r1', 'superseded', '1.0.0', { channel: 'staging', createdAt: '2026-11-28T00:00:00Z' });
    const beta = release('r2', 'superseded', '1.0.0', { channel: 'beta', promotedFrom: 'r1', createdAt: '2026-11-29T00:00:00Z' });
    const production = release('r3', 'published', '1.0.0', { channel: 'production', promotedFrom: 'r2', createdAt: '2026-11-30T00:00:00Z' });
    vi.mocked(releaseService.list).mockResolvedValue([staging, beta, production]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(production, [10]));

    renderDetailPage('r3');

    const strip = await screen.findByTestId('lineage-strip');
    const hops = within(strip).getAllByRole('listitem');
    expect(hops).toHaveLength(3);
    expect(hops[0]!).toHaveTextContent('1.0.0');
    expect(hops[0]!).toHaveTextContent('staging');
    expect(hops[1]!).toHaveTextContent('beta');
    expect(hops[2]!).toHaveTextContent('production');
    expect(within(strip).queryByTestId('lineage-truncated')).toBeNull();
  });

  it('hides the lineage strip for releases with no provenance', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([current]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(current, [10]));

    renderDetailPage('r2');
    expect(await screen.findByText('file0.bundle')).toBeVisible();
    expect(screen.queryByTestId('lineage-strip')).toBeNull();
  });

  it('notes the chain as truncated when the promoted-from release is missing', async () => {
    const orphan = release('r9', 'published', '2.0.0', { channel: 'production', promotedFrom: 'r-gone' });
    vi.mocked(releaseService.list).mockResolvedValue([orphan]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(orphan, [10]));

    renderDetailPage('r9');

    const strip = await screen.findByTestId('lineage-strip');
    expect(within(strip).getAllByRole('listitem')).toHaveLength(1);
    expect(within(strip).getByTestId('lineage-truncated')).toBeVisible();
  });

  it('exposes a copyable integrity SHA-256', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([current]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(current, [10]));

    renderDetailPage('r2');
    expect(await screen.findByTestId('release-sha')).toHaveTextContent('deadbeef0');
    expect(screen.getByTestId('copy-sha')).toHaveAttribute('aria-label', 'Copy integrity SHA-256');
  });

  it('renders a not-found state for a stale release id', async () => {
    // Existence resolves from the release list, not the failing detail fetch.
    vi.mocked(releaseService.list).mockResolvedValue([]);

    renderDetailPage('r-missing');
    expect(await screen.findByText('Release not found')).toBeVisible();
  });
});

describe('Release size budgets', () => {
  const current = release('r2', 'published', '1.1.0', { createdAt: '2026-12-01T00:00:00Z' });
  const warned = { ...current, budget_warning: { code: 'size_budget_exceeded' as const, budget_bytes: 1_048_576, actual_bytes: 1_572_864, previous_bytes: 900 } };

  const detail = (rel: Release, sizes: number[]): ReleaseWithArtifacts => ({
    release: rel,
    artifacts: sizes.map((size_bytes, i) => ({
      id: `a${rel.id}-${i}`, release_id: rel.id, s3_key: `orgs/o1/apps/app1/${rel.id}/file${i}.bundle`, sha256: `deadbeef${i}`, size_bytes, kind: i === 0 ? ('manifest' as const) : ('container' as const), created_at: '', updated_at: '',
    })),
  });

  it('shows the warning banner only when the release carries a budget warning', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([current]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(warned, [1_048_576, 524_288]));

    renderDetailPage('r2');

    const banner = await screen.findByTestId('budget-warning');
    expect(banner).toBeVisible();
    expect(banner).toHaveTextContent('Size budget exceeded');
    expect(banner).toHaveTextContent('Publish succeeded');
  });

  it('shows no banner and no budget pill when the app has no budget', async () => {
    vi.mocked(releaseService.list).mockResolvedValue([current]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(current, [100]));

    renderDetailPage('r2');

    expect(await screen.findByTestId('artifact-row')).toBeVisible();
    expect(screen.queryByTestId('budget-warning')).toBeNull();
    // No budget configured → no over/within pill next to the size.
    expect(screen.getByTestId('release-size')).not.toHaveTextContent('budget');
  });

  it('marks a release over budget when its total exceeds the app budget', async () => {
    vi.mocked(appService.get).mockResolvedValue({ ...app, size_budget_bytes: 1_048_576 });
    vi.mocked(releaseService.list).mockResolvedValue([current]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(warned, [1_572_864]));

    renderDetailPage('r2');

    const indicator = await screen.findByTestId('release-size');
    expect(indicator).toHaveTextContent('1.5 MB');
    expect(indicator).toHaveTextContent('over budget');
  });

  it('marks a release within budget when its total fits', async () => {
    vi.mocked(appService.get).mockResolvedValue({ ...app, size_budget_bytes: 1_048_576 });
    vi.mocked(releaseService.list).mockResolvedValue([current]);
    vi.mocked(releaseService.get).mockResolvedValue(detail(current, [100]));

    renderDetailPage('r2');

    const indicator = await screen.findByTestId('release-size');
    expect(indicator).toHaveTextContent('100 B');
    expect(indicator).toHaveTextContent('within budget');
  });
});
