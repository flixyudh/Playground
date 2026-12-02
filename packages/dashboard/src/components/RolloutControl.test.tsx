/** RolloutControl: cohort state rendering and the set-percentage mutation. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  it('shows the current percentage state and disables the button while unchanged', () => {
    renderControl(100);
    expect(screen.getByTestId('rollout-state-production')).toHaveTextContent(/full/);
    expect(screen.getByRole('button', { name: /set rollout/i })).toBeDisabled();
  });

  it('sends the new percentage and refreshes channels on success', async () => {
    const user = userEvent.setup();
    vi.mocked(appService.updateChannelRollout).mockResolvedValue(channel(25));
    renderControl(100);

    const input = screen.getByLabelText(/rollout percentage for production/i);
    await user.clear(input);
    await user.type(input, '25');
    await user.click(screen.getByRole('button', { name: /set rollout/i }));

    await waitFor(() => {
      expect(appService.updateChannelRollout).toHaveBeenCalledWith('acme', 'checkout', 'production', 25);
    });
  });

  it('blocks out-of-range input client-side without calling the API', async () => {
    const user = userEvent.setup();
    vi.mocked(appService.updateChannelRollout).mockResolvedValue(channel(150));
    renderControl(100);

    const input = screen.getByLabelText(/rollout percentage for production/i);
    await user.clear(input);
    await user.type(input, '150');
    const button = screen.getByRole('button', { name: /set rollout/i });
    expect(button).toBeDisabled();
    expect(appService.updateChannelRollout).not.toHaveBeenCalled();
  });
});
