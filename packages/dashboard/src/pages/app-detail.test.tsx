import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReleasesPanel } from './app-detail';
import { releaseService } from '../api/services/releases';
import { appService } from '../api/services/apps';
import { useAuthStore } from '../stores/auth';
import type { Channel, OrgMembership, Release, User } from '../api/types';

vi.mock('../api/services/releases', () => ({
  releaseService: {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    completeUpload: vi.fn(),
    publish: vi.fn(),
    rollback: vi.fn(),
    delete: vi.fn(),
  },
  uploadArtifact: vi.fn(),
}));
vi.mock('../api/services/apps', () => ({
  appService: { listChannels: vi.fn() },
}));

function release(id: string, status: Release['status'], version = '1.0.0'): Release {
  return {
    id,
    app_id: 'app1',
    version,
    platform: 'ios',
    runtime: 'hermes',
    status,
    release_channel: 'production',
    mf_manifest_key: `orgs/o1/apps/app1/${id}/mf-manifest.json`,
    published_at: status === 'draft' ? null : '2026-12-01T00:00:00Z',
    rolled_back_at: null,
    created_by: 'u1',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

const channel: Channel = {
  id: 'ch1',
  app_id: 'app1',
  name: 'production',
  target_release_id: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

function membershipWith(role: OrgMembership['role']): OrgMembership {
  return { org: { id: 'o1', name: 'Acme', slug: 'acme', created_at: '', updated_at: '' }, role };
}

const user: User = {
  id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: null,
};

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/acme/apps/checkout']}>
        <Routes>
          <Route path="/:org/apps/:app" element={<ReleasesPanel org="acme" appSlug="checkout" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user, memberships: [membershipWith('owner')], activeOrgSlug: 'acme' });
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

  it('hides publish/admin actions from members but keeps drafting (role-gated UI)', async () => {
    useAuthStore.setState({ user, memberships: [membershipWith('member')], activeOrgSlug: 'acme' });
    vi.mocked(releaseService.list).mockResolvedValue([release('r1', 'draft'), release('r2', 'published', '0.9.0')]);

    renderPanel();
    expect(await screen.findByText('1.0.0')).toBeVisible();
    // members may draft releases
    expect(screen.getByRole('button', { name: 'Upload release' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Roll back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});
