import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { toApiError } from '../api/client';
import type { Channel } from '../api/types';

// Pure: the cohort state a rollout percentage implies. Exported for tests.
export function rolloutState(percentage: number): string {
  if (percentage <= 0) return 'dark launch — pointer set, no device resolves it';
  if (percentage >= 100) return 'full — every device resolves the target';
  return `partial — ${percentage}% of devices get the target, the rest keep the previous release`;
}

// Pure: clamp a raw input to the 0-100 integer range the API accepts.
// Exported for tests; the range slider constrains its own value, so this
// stays as the canonical statement of the accepted domain.
export function clampRollout(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100) return null;
  return n;
}

/**
 * Staged-rollout control for one channel: shows the current percentage and
 * cohort state, and sets a new percentage (one-way raise in v1 — no force
 * flags, no auto-halt). The server buckets devices; this only relays the %.
 *
 * Designed as an inline range slider with a live mono readout (Stitch
 * channels screen). Commit-on-release: dragging updates the value and
 * readout live, the mutation fires only when the gesture ends, and an
 * unchanged value never hits the API — an accidental mid-drag cannot publish.
 */
export function RolloutControl({ org, appSlug, channel }: { org: string; appSlug: string; channel: Channel }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(channel.rollout_percentage ?? 100);
  const [error, setError] = useState<string | null>(null);

  const setRollout = useMutation({
    mutationFn: (percentage: number) => appService.updateChannelRollout(org, appSlug, channel.name, percentage),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
    },
    onError: (err) => setError(toApiError(err).message),
  });

  const commit = () => {
    if (setRollout.isPending || value === (channel.rollout_percentage ?? 100)) return;
    setRollout.mutate(value);
  };

  return (
    <div className="mt-1" data-testid={`rollout-${channel.name}`}>
      <p className="text-xs text-ink-3" data-testid={`rollout-state-${channel.name}`}>
        {rolloutState(channel.rollout_percentage ?? 100)}
      </p>
      <div className="mt-1 flex items-center gap-2">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          aria-label={`Staged rollout percentage — ${channel.name}`}
          disabled={setRollout.isPending}
          className="h-1.5 w-40 cursor-pointer accent-[color:var(--flota-accent)]"
          onChange={(e) => setValue(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
        />
        <span className="font-mono text-sm tabular-nums text-ink" data-testid={`rollout-value-${channel.name}`}>
          {value}%
        </span>
      </div>
      {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}
