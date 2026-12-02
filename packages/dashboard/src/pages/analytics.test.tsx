import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AnalyticsPanel } from './analytics';
import { appService } from '../api/services/apps';

vi.mock('../api/services/apps', () => ({
  appService: { analytics: vi.fn() },
}));

function renderPanel(env?: 'staging' | 'beta' | 'production') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AnalyticsPanel org="acme" appSlug="checkout" env={env} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(appService.analytics).mockResolvedValue([]);
});

describe('AnalyticsPanel', () => {
  it('renders the resolve_miss tab among the metric tabs', async () => {
    renderPanel();
    expect(await screen.findByRole('tab', { name: 'Resolve misses' })).toBeVisible();
    for (const label of ['Opens', 'Downloads', 'Installs', 'Rollbacks']) {
      expect(screen.getByRole('tab', { name: label })).toBeVisible();
    }
  });

  it('queries resolve_miss when its tab is selected', async () => {
    renderPanel();
    await userEvent.click(await screen.findByRole('tab', { name: 'Resolve misses' }));
    await vi.waitFor(() =>
      expect(vi.mocked(appService.analytics)).toHaveBeenLastCalledWith(
        'acme', 'checkout', expect.objectContaining({ metric: 'resolve_miss' }),
      ),
    );
  });

  it('scopes the query to the selected environment channel', async () => {
    renderPanel('staging');
    await vi.waitFor(() =>
      expect(vi.mocked(appService.analytics)).toHaveBeenLastCalledWith(
        'acme', 'checkout', expect.objectContaining({ channel: 'staging' }),
      ),
    );
  });
});
