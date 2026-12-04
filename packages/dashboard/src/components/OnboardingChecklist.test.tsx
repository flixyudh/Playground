import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OnboardingChecklist, buildOnboardingSteps } from './OnboardingChecklist';
import { appService } from '../api/services/apps';
import { releaseService } from '../api/services/releases';
import type { Channel, DeviceList } from '../api/types';

vi.mock('../api/services/apps', () => ({
  appService: { list: vi.fn(), listChannels: vi.fn(), listDevices: vi.fn() },
}));
vi.mock('../api/services/releases', () => ({
  releaseService: { list: vi.fn() },
}));

const channel = (name: string, target: string | null = null): Channel => ({
  id: `c-${name}`, created_at: '', updated_at: '', app_id: 'a1', name, target_release_id: target, rollout_percentage: 100,
});
const deviceList = (n: number): DeviceList => ({
  devices: Array.from({ length: n }, (_, i) => ({
    id: `d${i}`, created_at: '', updated_at: '', platform: 'ios', model: 'iPhone', os_version: '18',
    first_seen_at: '', last_seen_at: '', last_release_version: null,
  })),
  total: n, limit: 50, offset: 0,
});

function renderChecklist(org = 'acme') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/${org}/overview`]}>
        <Routes>
          <Route path="/:org/overview" element={<OnboardingChecklist org={org} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('buildOnboardingSteps', () => {
  it('with zero apps, every step is open and links into the real flows', () => {
    const steps = buildOnboardingSteps('acme', 0, null, 0, [], 0);
    expect(steps.map((s) => s.id)).toEqual(['create-app', 'upload-release', 'create-channel', 'resolve-check']);
    expect(steps.every((s) => !s.done)).toBe(true);
    // Each card targets its own flow — the register form for app creation
    // (Replay mx7d7ayb: all four previously pointed at /apps).
    expect(steps[0]!.to).toBe('/acme/apps/new');
  });

  it('counts only custom channels as the channel step (environment channels are born with the app)', () => {
    const envOnly = buildOnboardingSteps('acme', 1, 'checkout', 1, [channel('staging'), channel('beta'), channel('production')], 0);
    expect(envOnly.find((s) => s.id === 'create-channel')!.done).toBe(false);
    const withCustom = buildOnboardingSteps('acme', 1, 'checkout', 1, [channel('staging'), channel('canary')], 0);
    expect(withCustom.find((s) => s.id === 'create-channel')!.done).toBe(true);
  });

  it('marks steps done from the passed query state', () => {
    // production carries a target release (resolved); canary is a custom
    // channel; two releases and three devices complete every step.
    const steps = buildOnboardingSteps('acme', 1, 'checkout', 2, [channel('staging'), channel('production', 'r1'), channel('canary')], 3);
    expect(steps.every((s) => s.done)).toBe(true);
  });
});

describe('OnboardingChecklist', () => {
  beforeEach(() => {
    vi.mocked(appService.list).mockResolvedValue([]);
    vi.mocked(releaseService.list).mockResolvedValue([]);
    vi.mocked(appService.listChannels).mockResolvedValue([]);
    vi.mocked(appService.listDevices).mockResolvedValue(deviceList(0));
  });

  it('shows all four steps open for a zero-app org, with progress 0/4', () => {
    renderChecklist();
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('0/4 done');
    for (const id of ['create-app', 'upload-release', 'create-channel', 'resolve-check']) {
      expect(screen.getByTestId(`onboarding-step-${id}`)).toHaveAttribute('data-done', 'false');
    }
  });

  it('derives completion from live query state as the org fills in', async () => {
    vi.mocked(appService.list).mockResolvedValue([
      { id: 'a1', created_at: '', updated_at: '', org_id: 'o1', name: 'Checkout', slug: 'checkout', kind: 'host', bundle_id: '', min_host_version: '1.0.0', size_budget_bytes: null },
    ]);
    vi.mocked(releaseService.list).mockResolvedValue([
      { id: 'r1', created_at: '', updated_at: '', app_id: 'a1', version: '1.0.0', platform: 'ios', runtime: 'jsc', status: 'published', release_channel: 'staging', mf_manifest_key: '', published_at: '', rolled_back_at: null, promoted_from_release_id: null, budget_warning: null, created_by: null },
    ]);
    renderChecklist();
    await screen.findByTestId('onboarding-step-upload-release');
    // The releases query enables only after the apps query resolves — wait
    // for each derived state to settle.
    await waitFor(() => expect(screen.getByTestId('onboarding-step-create-app')).toHaveAttribute('data-done', 'true'));
    await waitFor(() => expect(screen.getByTestId('onboarding-step-upload-release')).toHaveAttribute('data-done', 'true'));
    expect(screen.getByTestId('onboarding-step-create-channel')).toHaveAttribute('data-done', 'false');
  });

  it('links steps into the actual flows', () => {
    renderChecklist();
    expect(screen.getByTestId('onboarding-step-create-app')).toHaveAttribute('href', '/acme/apps/new');
  });
});
