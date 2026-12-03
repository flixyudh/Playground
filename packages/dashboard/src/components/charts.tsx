import type { AggRow, AnalyticsMetric } from '../api/types';

export interface ChartSeries {
  group: string;
  points: { bucket: string; count: number }[];
}

export interface MappedAnalytics {
  buckets: string[];
  series: ChartSeries[];
  total: number;
}

// Pure transform: sparse AggRow[] (server returns only buckets with events,
// one row per bucket×group) into a dense per-group series over the union of
// buckets, ordered by bucket. This is the exact contract the charts draw.
export function mapAnalyticsRows(rows: AggRow[]): MappedAnalytics {
  const buckets = [...new Set(rows.map((r) => r.bucket))].sort();
  const byGroup = new Map<string, Map<string, number>>();
  for (const row of rows) {
    let series = byGroup.get(row.group);
    if (!series) {
      series = new Map();
      byGroup.set(row.group, series);
    }
    series.set(row.bucket, row.count);
  }
  const series: ChartSeries[] = [...byGroup.entries()].map(([group, counts]) => ({
    group,
    points: buckets.map((bucket) => ({ bucket, count: counts.get(bucket) ?? 0 })),
  }));
  return { buckets, series, total: rows.reduce((sum, r) => sum + r.count, 0) };
}

export const METRIC_LABELS: Record<AnalyticsMetric, string> = {
  open: 'Opens',
  download: 'Downloads',
  install: 'Installs',
  rollback: 'Rollbacks',
  resolve_miss: 'Resolve misses',
};

// Chart palette reads the same CSS variables the token layer uses
// (styles.css), so SVG colors flip with the theme like every other surface.
// Index-order pairing with --chart-1..5 (primary/secondary/danger then the
// two extra series); the fallback covers the impossible "more groups than
// palette entries" index.
const GROUP_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
] as const;

// Draw coordinates for one polyline over width/height minus label gutters.
function linePoints(series: number[], width: number, height: number, max: number): string {
  const step = series.length > 1 ? width / (series.length - 1) : 0;
  return series
    .map((count, i) => `${(i * step).toFixed(1)},${(height - (max === 0 ? 0 : (count / max) * height)).toFixed(1)}`)
    .join(' ');
}

export interface ChartProps {
  data: MappedAnalytics;
  width?: number;
  height?: number;
}

// Hand-rolled SVG per the spec's chart criteria (strict TS, no SSR, no
// external chart dependency). Line chart: one polyline per group.
export function LineChart({ data, width = 640, height = 240 }: ChartProps) {
  const padLeft = 36;
  const padBottom = 24;
  const innerW = width - padLeft - 8;
  const innerH = height - padBottom - 8;
  const max = Math.max(1, ...data.series.flatMap((s) => s.points.map((p) => p.count)));

  return (
    <svg role="img" aria-label="Events over time" viewBox={`0 0 ${width} ${height}`} className="w-full">
      {[0, 0.5, 1].map((f) => {
        const y = 8 + innerH - f * innerH;
        return <line key={f} x1={padLeft} x2={width - 8} y1={y} y2={y} stroke="var(--chart-grid)" strokeWidth="1" />;
      })}
      {data.series.map((s, idx) => (
        <polyline
          key={s.group}
          points={linePoints(s.points.map((p) => p.count), innerW, innerH, max)}
          transform={`translate(${padLeft},8)`}
          fill="none"
          stroke={GROUP_COLORS[idx % GROUP_COLORS.length] ?? 'var(--chart-1)'}
          strokeWidth="2"
        />
      ))}
      {data.buckets.length > 0 ? (
        <>
          <text x={padLeft} y={height - 6} fontSize="10" fill="var(--chart-label)">{data.buckets[0]}</text>
          <text x={width - 8} y={height - 6} fontSize="10" fill="var(--chart-label)" textAnchor="end">{data.buckets[data.buckets.length - 1]}</text>
        </>
      ) : null}
      <text x={2} y={16} fontSize="10" fill="var(--chart-label)">{max}</text>
    </svg>
  );
}

// Bar chart: grouped bars per bucket, one bar per group.
export function BarChart({ data, width = 640, height = 240 }: ChartProps) {
  const padLeft = 36;
  const padBottom = 24;
  const innerW = width - padLeft - 8;
  const innerH = height - padBottom - 8;
  const max = Math.max(1, ...data.series.flatMap((s) => s.points.map((p) => p.count)));
  const bucketW = data.buckets.length > 0 ? innerW / data.buckets.length : 0;
  const barW = data.series.length > 0 ? (bucketW * 0.7) / data.series.length : 0;

  return (
    <svg role="img" aria-label="Events per bucket" viewBox={`0 0 ${width} ${height}`} className="w-full">
      {[0, 0.5, 1].map((f) => {
        const y = 8 + innerH - f * innerH;
        return <line key={f} x1={padLeft} x2={width - 8} y1={y} y2={y} stroke="var(--chart-grid)" strokeWidth="1" />;
      })}
      {data.series.map((s, gIdx) =>
        s.points.map((p, bIdx) => {
          const h = max === 0 ? 0 : (p.count / max) * innerH;
          return (
            <rect
              key={`${s.group}-${p.bucket}`}
              x={padLeft + bIdx * bucketW + gIdx * barW}
              y={8 + innerH - h}
              width={Math.max(barW - 1, 2)}
              height={h}
              fill={GROUP_COLORS[gIdx % GROUP_COLORS.length] ?? 'var(--chart-1)'}
            />
          );
        }),
      )}
    </svg>
  );
}

export function Legend({ data }: { data: MappedAnalytics }) {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-ink-2">
      {data.series.map((s, idx) => (
        <li key={s.group} className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: GROUP_COLORS[idx % GROUP_COLORS.length] ?? 'var(--chart-1)' }} />
          {s.group}
        </li>
      ))}
    </ul>
  );
}
