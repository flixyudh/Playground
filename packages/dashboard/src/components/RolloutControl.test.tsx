/** RolloutControl: the designed range slider, commit-on-release, and the pure helpers. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RolloutControl, clampRollout, rolloutState } from './RolloutControl';
import { appService } from '../api/services/apps';
import type { Channel } from '../api/types';

vi.mock('../api/services/apps', () => ({
  appService: { updateChannelRollout: vi.fn() },
}));

beforeEach(() => {
  vi.mocked(appService.updateChannelRollout).mockReset();
});

function channel(rolloutPercentage: number): Channel {
  return {
    id: 'ch1',
    app_id: 'app1',
    name: 'production',
    target_release_id: 'rel-2',
    rollout_percentage: rolloutPercentage,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

function renderControl(rolloutPercentage: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RolloutControl org="acme" appSlug="checkout" channel={channel(rolloutPercentage)} />
    </QueryClientProvider>,
  );
}

function slider() {
  return screen.getByRole('slider', { name: /staged rollout percentage — production/i });
}

describe('rolloutState (pure)', () => {
  it('names dark launch, partial, and full states', () => {
    expect(rolloutState(0)).toMatch(/dark launch/);
    expect(rolloutState(25)).toMatch(/partial/);
    expect(rolloutState(100)).toMatch(/full/);
  });
});

describe('clampRollout (pure)', () => {
  it('accepts integers 0-100 and rejects everything else', () => {
    expect(clampRollout('0')).toBe(0);
    expect(clampRollout('100')).toBe(100);
    expect(clampRollout('25')).toBe(25);
    expect(clampRollout('-1')).toBeNull();
    expect(clampRollout('101')).toBeNull();
    expect(clampRollout('12.5')).toBeNull();
    expect(clampRollout('abc')).toBeNull();
  });
});

describe('RolloutControl', () => {
  it('renders the designed range slider with the current value and a live mono readout', () => {
    renderControl(100);
    const handle = slider();
    expect(handle).toHaveAttribute('type', 'range');
    expect(handle).toHaveAttribute('min', '0');
    expect(handle).toHaveAttribute('max', '100');
    expect(handle).toHaveAttribute('step', '1');
    expect(handle).toHaveValue('100');
    expect(screen.getByTestId('rollout-value-production')).toHaveTextContent('100%');
    expect(screen.getByTestId('rollout-state-production')).toHaveTextContent(/full/);
  });

  it('updates the readout while dragging and commits only on release', async () => {
    vi.mocked(appService.updateChannelRollout).mockResolvedValue(channel(25));
    renderControl(100);

    fireEvent.change(slider(), { target: { value: '25' } });
    expect(screen.getByTestId('rollout-value-production')).toHaveTextContent('25%');
    expect(appService.updateChannelRollout).not.toHaveBeenCalled();

    fireEvent.keyUp(slider(), { key: 'ArrowRight' });
    await waitFor(() => {
      expect(appService.updateChannelRollout).toHaveBeenCalledWith('acme', 'checkout', 'production', 25);
    });
  });

  it('never calls the API when the value is unchanged at release', () => {
    renderControl(100);
    fireEvent.keyUp(slider(), { key: 'Enter' });
    expect(appService.updateChannelRollout).not.toHaveBeenCalled();
  });

  it('surfaces mutation errors and keeps the slider usable afterwards', async () => {
    vi.mocked(appService.updateChannelRollout).mockRejectedValueOnce(new Error('rollout window locked'));
    renderControl(100);

    fireEvent.change(slider(), { target: { value: '25' } });
    fireEvent.keyUp(slider(), { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('rollout window locked')).toBeInTheDocument();
    });
  });
});
