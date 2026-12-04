import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { mapAnalyticsRows, METRIC_LABELS, LineChart, BarChart, Legend } from '../components/charts';
import { Alert, Card, EmptyState, FilterChipGroup, Select, Spinner } from '../components/ui';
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
      {/* Design filter chips (analytics.html): active = accent-soft/success,
          inactive = surface-2 + edge. Date range and group-by stay functional
          selects styled as the design's surface pills. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChipGroup
          groupLabel="Metric"
          value={metric}
          onChange={setMetric}
          options={METRICS.map((m) => ({ value: m, label: METRIC_LABELS[m] }))}
        />
        <div className="flex items-center gap-2">
          <Select
            aria-label="Date range"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            wrapperClassName="w-auto"
            className="text-ink-2"
          >
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </Select>
          <Select
            aria-label="Group by"
            value={by}
            onChange={(e) => setBy(e.target.value as (typeof GROUP_BY)[number])}
            wrapperClassName="w-auto"
            className="text-ink-2"
          >
            {GROUP_BY.map((g) => (
              <option key={g} value={g}>by {g}</option>
            ))}
          </Select>
          <span className="text-sm tabular-nums text-ink-3">{data.total} events</span>
        </div>
      </div>

      {data.series.length === 0 ? (
        <EmptyState title={`No ${METRIC_LABELS[metric].toLowerCase()} reported yet`} hint="Devices report these events through the SDK — none have landed in this range." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">{METRIC_LABELS[metric]} over time</h2>
              <Legend data={data} />
            </div>
            <LineChart data={data} />
          </Card>
          <Card className="flex flex-col gap-3">
            <h2 className="text-base font-semibold text-ink">Breakdown by {by}</h2>
            <BarChart data={data} />
          </Card>
        </div>
      )}
    </div>
  );
}
