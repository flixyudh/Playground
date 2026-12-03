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
  vi.mocked(appService.analytics).mockResolvedValue([
    { bucket: '2026-12-01', group: 'ios', count: 4 },
    { bucket: '2026-12-01', group: 'android', count: 2 },
  ]);
});

// Metrics render as the design's filter chips (a role=group of
// aria-pressed buttons), not a tablist. The panel shows a spinner until the
// query resolves, so every caller awaits the group first.
async function findMetricGroup() {
  return screen.findByRole('group', { name: 'Metric' });
}

function metricChip(name: string) {
  const group = screen.getByRole('group', { name: 'Metric' });
  const chip = [...group.querySelectorAll('button')].find((b) => b.textContent === name);
  if (!chip) throw new Error(`Metric chip "${name}" not found`);
  return chip;
}

describe('AnalyticsPanel', () => {
  it('renders the metric chips with resolve_miss selectable among them', async () => {
    renderPanel();
    await findMetricGroup();
    for (const label of ['Opens', 'Downloads', 'Installs', 'Rollbacks', 'Resolve misses']) {
      expect(metricChip(label)).toBeVisible();
    }
    expect(metricChip('Opens').getAttribute('aria-pressed')).toBe('true');
  });

  it('queries resolve_miss when its chip is selected and marks it active', async () => {
    renderPanel();
    await findMetricGroup();
    await userEvent.click(metricChip('Resolve misses'));
    await vi.waitFor(() =>
      expect(vi.mocked(appService.analytics)).toHaveBeenLastCalledWith(
        'acme', 'checkout', expect.objectContaining({ metric: 'resolve_miss' }),
      ),
    );
    await vi.waitFor(() => {
      expect(metricChip('Resolve misses').getAttribute('aria-pressed')).toBe('true');
      expect(metricChip('Opens').getAttribute('aria-pressed')).toBe('false');
    });
  });

  it('scopes the query to the selected environment channel', async () => {
    renderPanel('staging');
    await vi.waitFor(() =>
      expect(vi.mocked(appService.analytics)).toHaveBeenLastCalledWith(
        'acme', 'checkout', expect.objectContaining({ channel: 'staging' }),
      ),
    );
  });

  it('keeps the group-by select over the same data', async () => {
    renderPanel();
    await vi.waitFor(() => expect(screen.getByRole('img', { name: 'Events over time' })).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText('Group by'), 'release');
    await vi.waitFor(() =>
      expect(vi.mocked(appService.analytics)).toHaveBeenLastCalledWith(
        'acme', 'checkout', expect.objectContaining({ by: 'release' }),
      ),
    );
  });

  it('renders both chart cards from the fetched series', async () => {
    vi.mocked(appService.analytics).mockResolvedValue([
      { bucket: '2026-12-01', group: 'ios', count: 4 },
      { bucket: '2026-12-01', group: 'android', count: 2 },
    ]);
    renderPanel();
    expect(await screen.findByRole('heading', { name: /over time/ })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Events over time' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Events per bucket' })).toBeInTheDocument();
    expect(screen.getByText('6 events')).toBeInTheDocument();
  });

  it('shows the empty state when the range has no events', async () => {
    vi.mocked(appService.analytics).mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText('No opens reported yet')).toBeVisible();
  });
});
