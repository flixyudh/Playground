import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DevicesPanel } from './devices';
import { appService } from '../api/services/apps';
import type { DeviceList } from '../api/types';

vi.mock('../api/services/apps', () => ({
  appService: { listDevices: vi.fn() },
}));

const device = (id: string): DeviceList['devices'][number] => ({
  id, created_at: '', updated_at: '', platform: 'ios', model: 'iPhone 15', os_version: '18.1',
  first_seen_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-02T00:00:00Z', last_release_version: '1.0.0',
});

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DevicesPanel org="acme" appSlug="checkout" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('DevicesPanel', () => {
  it('renders the inventory rows and total', async () => {
    vi.mocked(appService.listDevices).mockResolvedValue({ devices: [device('d1'), device('d2')], total: 2, limit: 50, offset: 0 });
    renderPanel();
    expect(await screen.findAllByTestId('device-row')).toHaveLength(2);
    expect(screen.getByText('2 total')).toBeVisible();
  });

  it('paginates and disables Previous on the first page', async () => {
    vi.mocked(appService.listDevices).mockResolvedValue({ devices: [device('d1')], total: 51, limit: 50, offset: 0 });
    renderPanel();
    await screen.findByTestId('device-row');
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await vi.waitFor(() =>
      expect(vi.mocked(appService.listDevices)).toHaveBeenLastCalledWith('acme', 'checkout', 50, 50),
    );
  });

  it('shows an empty state before any device resolves', async () => {
    vi.mocked(appService.listDevices).mockResolvedValue({ devices: [], total: 0, limit: 50, offset: 0 });
    renderPanel();
    expect(await screen.findByText('No devices seen yet')).toBeVisible();
  });
});
