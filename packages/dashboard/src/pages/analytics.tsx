import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { mapAnalyticsRows, METRIC_LABELS, LineChart, BarChart, Legend } from '../components/charts';
import { Alert, EmptyState, Spinner } from '../components/ui';
import { toApiError } from '../api/client';
import type { AnalyticsMetric } from '../api/types';
import type { Environment } from '../lib/environments';

const METRICS = ['open', 'download', 'install', 'rollback', 'resolve_miss'] as const satisfies readonly AnalyticsMetric[];
const GROUP_BY = ['release', 'platform', 'version'] as const;

// Metric tabs, date range, group-by; line + bar over the same data. While a
// new range fetches, the last fetched frame stays on screen. An environment
// (from the app-detail switcher) scopes every metric to events attributed
// to releases on that environment's channel.
export function AnalyticsPanel({ org, appSlug, env = 'all' }: { org: string; appSlug: string; env?: Environment | 'all' }) {
  const [metric, setMetric] = useState<AnalyticsMetric>('open');
  const [days, setDays] = useState(7);
  const [by, setBy] = useState<(typeof GROUP_BY)[number]>('platform');

  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  const channel = env === 'all' ? undefined : env;
  const query = useQuery({
    queryKey: ['analytics', org, appSlug, metric, days, by, channel ?? 'all'],
    queryFn: () =>
      appService.analytics(org, appSlug, {
        metric,
        from: from.toISOString(),
        to: to.toISOString(),
        groupBy: days <= 2 ? 'hour' : 'day',
        by,
        channel,
      }),
    placeholderData: keepPreviousData,
  });

  if (query.isPending) return <Spinner />;
  if (query.isError) return <Alert>{toApiError(query.error).message}</Alert>;

  const data = mapAnalyticsRows(query.data);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border border-edge-strong bg-surface text-sm" role="tablist" aria-label="Metric">
          {METRICS.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={metric === m}
              onClick={() => setMetric(m)}
              className={`px-3 py-1 ${metric === m ? 'bg-accent text-accent-contrast' : 'text-ink-2 hover:bg-surface-2'}`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>
        <select
          aria-label="Date range"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="rounded-md border border-edge-strong bg-surface px-3 py-1.5 text-sm"
        >
          <option value={1}>Last 24 hours</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
        </select>
        <select
          aria-label="Group by"
          value={by}
          onChange={(e) => setBy(e.target.value as (typeof GROUP_BY)[number])}
          className="rounded-md border border-edge-strong bg-surface px-3 py-1.5 text-sm"
        >
          {GROUP_BY.map((g) => (
            <option key={g} value={g}>by {g}</option>
          ))}
        </select>
        <span className="text-sm text-ink-3">{data.total} events</span>
      </div>

      {data.series.length === 0 ? (
        <EmptyState title={`No ${METRIC_LABELS[metric].toLowerCase()} reported yet`} hint="Devices report these events through the SDK — none have landed in this range." />
      ) : (
        <>
          <div className="rounded-lg border border-edge bg-surface p-4">
            <Legend data={data} />
            <LineChart data={data} />
          </div>
          <div className="rounded-lg border border-edge bg-surface p-4">
            <BarChart data={data} />
          </div>
        </>
      )}
    </div>
  );
}
