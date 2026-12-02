import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { Button, Input } from './ui';
import { toApiError } from '../api/client';
import type { Channel } from '../api/types';

// Pure: the cohort state a rollout percentage implies. Exported for tests.
export function rolloutState(percentage: number): string {
  if (percentage <= 0) return 'dark launch — pointer set, no device resolves it';
  if (percentage >= 100) return 'full — every device resolves the target';
  return `partial — ${percentage}% of devices get the target, the rest keep the previous release`;
}

// Pure: clamp a raw input to the 0-100 integer range the API accepts.
export function clampRollout(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100) return null;
  return n;
}

/**
 * Staged-rollout control for one channel: shows the current percentage and
 * cohort state, and sets a new percentage (one-way raise in v1 — no force
 * flags, no auto-halt). The server buckets devices; this only relays the %.
 */
export function RolloutControl({ org, appSlug, channel }: { org: string; appSlug: string; channel: Channel }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(channel.rollout_percentage ?? 100));
  const [error, setError] = useState<string | null>(null);

  const setRollout = useMutation({
    mutationFn: (percentage: number) => appService.updateChannelRollout(org, appSlug, channel.name, percentage),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
    },
    onError: (err) => setError(toApiError(err).message),
  });

  const parsed = clampRollout(value);
  const unchanged = parsed === null || parsed === (channel.rollout_percentage ?? 100);

  return (
    <div className="mt-1" data-testid={`rollout-${channel.name}`}>
      <p className="text-xs text-slate-500" data-testid={`rollout-state-${channel.name}`}>
        {rolloutState(channel.rollout_percentage ?? 100)}
      </p>
      <div className="mt-1 flex items-center gap-2">
        <Input
          aria-label={`Rollout percentage for ${channel.name}`}
          className="w-20"
          type="number"
          min={0}
          max={100}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button
          variant="secondary"
          disabled={unchanged || setRollout.isPending}
          onClick={() => {
            if (parsed === null) {
              setError('Rollout percentage must be an integer between 0 and 100.');
              return;
            }
            setRollout.mutate(parsed);
          }}
        >
          {setRollout.isPending ? 'Setting…' : 'Set rollout'}
        </Button>
      </div>
      {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
