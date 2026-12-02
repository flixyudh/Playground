import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { channelService } from '../api/services/channels';
import { releaseService } from '../api/services/releases';
import { useAuthStore } from '../stores/auth';
import { canPerform } from '../lib/roles';
import { isEnvironment, ENVIRONMENTS } from '../lib/environments';
import { formatBytes, formatDateTime } from '../lib/format';
import { bytesToMb, mbToBytes } from '../lib/release-metrics';
import { RolloutControl } from '../components/RolloutControl';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Spinner } from '../components/ui';
import { toApiError } from '../api/client';
import type { App, Channel, Release } from '../api/types';
import type { Environment } from '../lib/environments';

type SortColumn = 'name' | 'environment' | 'target' | 'rollout';
type SortDirection = 'asc' | 'desc';

// A channel row joined with its resolved target release, if any.
interface ChannelRow {
  channel: Channel;
  // Environment namespace for reserved channels, null for custom ones.
  environment: string | null;
  target: Release | null;
}

// Pure: joins channels with their target releases and derives each row's
// environment label. Exported for tests.
export function buildChannelRows(channels: Channel[], releases: Release[]): ChannelRow[] {
  const byId = new Map(releases.map((r) => [r.id, r]));
  return channels.map((channel) => ({
    channel,
    environment: isEnvironment(channel.name) ? channel.name : null,
    target: channel.target_release_id ? (byId.get(channel.target_release_id) ?? null) : null,
  }));
}

// Pure: orders rows by the active sort column. Environment sorts in promote
// order (staging, beta, production, then custom); ties and missing values
// (e.g. a channel with no target yet) fall back to channel name for stable
// output. Exported for tests.
export function sortChannelRows(rows: ChannelRow[], column: SortColumn, direction: SortDirection): ChannelRow[] {
  const values: Record<SortColumn, (row: ChannelRow) => string | number | null> = {
    name: (row) => row.channel.name,
    environment: (row) => environmentRank(row.environment),
    target: (row) => row.target?.version ?? null,
    rollout: (row) => row.channel.rollout_percentage,
  };
  const pick = values[column];
  // Direction folds into the comparator so nulls ("no target yet") stay last
  // in both directions; ties fall back to channel name for stable output.
  const cmp = (a: ChannelRow, b: ChannelRow): number => {
    const va = pick(a);
    const vb = pick(b);
    if (va == null && vb == null) return a.channel.name.localeCompare(b.channel.name);
    if (va == null) return 1;
    if (vb == null) return -1;
    if (va === vb) return a.channel.name.localeCompare(b.channel.name);
    const order = va < vb ? -1 : 1;
    return direction === 'asc' ? order : -order;
  };
  return [...rows].sort(cmp);
}

// Pure: environment filter over joined rows. Selecting one reserved namespace
// keeps just that environment's channels; custom channels surface under 'all'
// only, mirroring how the app-detail switcher treats 'all'. Exported for tests.
export function filterChannelRows(rows: ChannelRow[], filter: Environment | 'all'): ChannelRow[] {
  if (filter === 'all') return rows;
  return rows.filter((r) => r.environment === filter);
}

// Pure: promote order for the reserved environments, custom channels last —
// the same order groupChannelsByEnvironment uses for grouping.
function environmentRank(environment: string | null): number {
  if (environment == null) return ENVIRONMENTS.length;
  return ENVIRONMENTS.indexOf(environment as (typeof ENVIRONMENTS)[number]);
}

const SORT_LABELS: Record<SortColumn, string> = {
  name: 'Channel',
  environment: 'Environment',
  target: 'Target release',
  rollout: 'Rollout',
};

// Sortable header: the active column shows a direction indicator.
function SortHeader({ column, sort, onSort }: { column: SortColumn; sort: { column: SortColumn; direction: SortDirection }; onSort: (column: SortColumn) => void }) {
  const active = sort.column === column;
  return (
    <th className="px-4 py-2" aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => onSort(column)} className={`inline-flex items-center gap-1 ${active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}>
        {SORT_LABELS[column]}
        <span aria-hidden="true">{active ? (sort.direction === 'asc' ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );
}

function ChannelTable({ org, appSlug, channels, releases, envFilter, onOpenHistory }: { org: string; appSlug: string; channels: Channel[]; releases: Release[]; envFilter: Environment | 'all'; onOpenHistory: (channel: Channel) => void }) {
  const [sort, setSort] = useState<{ column: SortColumn; direction: SortDirection }>({ column: 'environment', direction: 'asc' });

  const onSort = (column: SortColumn) => {
    setSort((prev) => (prev.column === column ? { column, direction: prev.direction === 'asc' ? 'desc' : 'asc' } : { column, direction: 'asc' }));
  };

  const rows = useMemo(() => {
    const joined = buildChannelRows(channels, releases);
    return sortChannelRows(filterChannelRows(joined, envFilter), sort.column, sort.direction);
  }, [channels, releases, envFilter, sort.column, sort.direction]);

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-sm" data-testid="channels-table">
        <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
          <tr>
            <SortHeader column="name" sort={sort} onSort={onSort} />
            <SortHeader column="environment" sort={sort} onSort={onSort} />
            <SortHeader column="target" sort={sort} onSort={onSort} />
            <SortHeader column="rollout" sort={sort} onSort={onSort} />
            <th className="px-4 py-2" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ channel, environment, target }) => (
            <tr key={channel.id} data-testid="channel-row" className="border-t border-slate-100 align-top">
              <td className="px-4 py-2 font-medium">{channel.name}</td>
              <td className="px-4 py-2">
                <Badge value={environment ?? 'custom channel'} className={environment ? '' : '!bg-slate-50 !text-slate-400'} />
              </td>
              <td className="px-4 py-2">
                {target ? (
                  <span data-testid={`channel-target-${channel.name}`}>
                    <span className="font-mono text-xs">{target.version}</span>
                    <span className="block text-xs text-slate-500">created {formatDateTime(target.created_at)}</span>
                  </span>
                ) : (
                  <span className="text-xs text-slate-500">no target yet</span>
                )}
              </td>
              <td className="px-4 py-2">
                <RolloutControl org={org} appSlug={appSlug} channel={channel} />
              </td>
              <td className="px-4 py-2 text-right">
                <Button variant="secondary" data-testid={`channel-history-${channel.name}`} onClick={() => onOpenHistory(channel)}>
                  History
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Size budget form: edited in MB, stored as bytes, clearable to null.
// Keyed by the app's current budget upstream so a refetch (save, clear,
// refetch after another admin's change) resets the input state.
export function BudgetForm({ app, org }: { app: App; org: string }) {
  const appSlug = app.slug;
  const queryClient = useQueryClient();
  const [mb, setMb] = useState(() => (app.size_budget_bytes == null ? '' : String(bytesToMb(app.size_budget_bytes))));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: (budget: number | null) => appService.update(org, appSlug, { size_budget_bytes: budget }),
    onSuccess: () => {
      setSaved(true);
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['app', org, appSlug] });
    },
    onError: (err) => {
      setSaved(false);
      setError(toApiError(err).message);
    },
  });

  const parsed = mb.trim() === '' ? null : Number(mb);
  const invalid = parsed != null && (!Number.isFinite(parsed) || parsed <= 0);

  const submit = () => {
    if (parsed == null) return; // nothing entered — Save is disabled
    if (invalid) return;
    save.mutate(mbToBytes(parsed));
  };

  return (
    <div>
      <p className="mt-1 text-sm text-slate-500">
        Warn-only cap on a release's total artifact size (values above the budget are reported, never blocked).
        {app.size_budget_bytes != null ? ` Current budget: ${formatBytes(app.size_budget_bytes)}.` : ' No budget set.'}
      </p>
      {saved ? <Alert tone="success">Size budget saved.</Alert> : null}
      {error ? <Alert>{error}</Alert> : null}
      <div className="mt-2 flex items-end gap-2">
        <Field label="Size budget (MB)" error={invalid ? 'Enter a positive number of MB' : null}>
          <Input
            aria-label="Size budget in MB"
            type="number"
            min="0"
            step="any"
            placeholder="e.g. 50"
            className="w-40"
            value={mb}
            onChange={(e) => {
              setMb(e.target.value);
              setSaved(false);
            }}
          />
        </Field>
        <Button onClick={submit} disabled={parsed == null || invalid || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save budget'}
        </Button>
        {app.size_budget_bytes != null ? (
          <Button variant="secondary" onClick={() => save.mutate(null)} disabled={save.isPending}>
            Clear
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// Per-channel history drawer (D2): the D1 event stream for one channel,
// newest first. Loading/error/empty states follow the panel's existing
// patterns (Spinner, Alert, EmptyState).
function ChannelHistoryDrawer({ org, appSlug, channel, onClose }: { org: string; appSlug: string; channel: Channel; onClose: () => void }) {
  const history = useQuery({
    queryKey: ['channels', org, appSlug, 'history', channel.id],
    queryFn: () => channelService.history(org, appSlug, channel.name),
  });

  return (
    <Modal title={`History — ${channel.name}`} onClose={onClose}>
      {history.isPending ? <Spinner label="Loading history" /> : null}
      {history.isError ? (
        <Alert>
          {toApiError(history.error).message}{' '}
          <Button variant="secondary" className="ml-2" onClick={() => history.refetch()}>
            Retry
          </Button>
        </Alert>
      ) : null}
      {history.data && history.data.length === 0 ? (
        <EmptyState title="No recorded history" hint="Events are recorded from the first publish, promote, rollback, or retarget after channel history shipped. Older channels have none." />
      ) : null}
      {history.data && history.data.length > 0 ? (
        <ul className="space-y-2 text-sm" data-testid="channel-history-list">
          {history.data.map((event) => (
            <li key={event.id} data-testid="channel-history-event" className="flex items-start justify-between gap-3 rounded-md border border-slate-200 px-3 py-2">
              <div>
                <p>
                  <Badge value={event.event_type} /> <span className="font-mono text-xs">{event.release_version}</span>
                </p>
                <p className="text-xs text-slate-500">
                  {event.actor_name || event.actor_email || 'Unknown actor'} · {formatDateTime(event.created_at)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </Modal>
  );
}

// App settings: device key mint/rotate (shown once), size budget, channels, danger zone.
export function AppSettingsPanel({ org, appSlug }: { org: string; appSlug: string }) {
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canManage = role != null && canPerform(role, 'apps.manage');
  const queryClient = useQueryClient();
  const [deviceKey, setDeviceKey] = useState<string | null>(null);
  const [channelName, setChannelName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [historyChannel, setHistoryChannel] = useState<Channel | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // Same ?env= URL-state convention as the app-detail env switcher: an
  // invalid or absent param means the unfiltered view.
  const envParam = searchParams.get('env');
  const envFilter: Environment | 'all' = envParam != null && isEnvironment(envParam) ? envParam : 'all';

  const channels = useQuery({ queryKey: ['channels', org, appSlug], queryFn: () => appService.listChannels(org, appSlug), enabled: canManage });
  const releases = useQuery({ queryKey: ['releases', org, appSlug], queryFn: () => releaseService.list(org, appSlug), enabled: canManage });
  const app = useQuery({ queryKey: ['app', org, appSlug], queryFn: () => appService.get(org, appSlug), enabled: canManage });

  const mintKey = useMutation({
    mutationFn: () => appService.mintDeviceKey(org, appSlug),
    onSuccess: (res) => setDeviceKey(res.key),
    onError: (err) => setError(toApiError(err).message),
  });
  const addChannel = useMutation({
    mutationFn: () => appService.createChannel(org, appSlug, channelName),
    onSuccess: () => {
      setChannelName('');
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
    },
    onError: (err) => setError(toApiError(err).message),
  });
  const deleteApp = useMutation({
    mutationFn: () => appService.delete(org, appSlug),
    onError: (err) => setError(toApiError(err).message),
  });

  if (!canManage) {
    return <EmptyState title="Settings are admin-only" hint="Device keys, channels, and deletion need the admin role." />;
  }

  return (
    <div className="space-y-6">
      {error ? <Alert>{error}</Alert> : null}
      <Card>
        <h3 className="font-medium text-slate-900">Device key</h3>
        <p className="mt-1 text-sm text-slate-500">
          Devices authenticate resolve/event calls with <code className="font-mono text-xs">X-FloTA-App-Key</code>. Rotating invalidates the old key.
        </p>
        {deviceKey ? (
          <Alert tone="success">New device key — copy it now, it is shown exactly once: <code className="break-all font-mono text-xs">{deviceKey}</code></Alert>
        ) : null}
        <Button className="mt-2" onClick={() => mintKey.mutate()} disabled={mintKey.isPending}>{mintKey.isPending ? 'Minting…' : 'Mint / rotate key'}</Button>
      </Card>

      <Card>
        <h3 className="font-medium text-slate-900">Size budget</h3>
        {app.isPending ? <Spinner /> : app.data ? <BudgetForm key={app.data.size_budget_bytes ?? 'none'} app={app.data} org={org} /> : null}
      </Card>

      <Card>
        <h3 className="font-medium text-slate-900">Channels</h3>
        {channels.isPending || releases.isPending ? (
          <Spinner />
        ) : (channels.data ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">No channels — publishing creates the release's channel automatically.</p>
        ) : (
          <div className="mt-2 space-y-3 text-sm">
            <Field label="Environment">
              <Select
                aria-label="Filter channels by environment"
                className="w-auto"
                value={envFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setSearchParams(next === 'all' ? {} : { env: next });
                }}
              >
                <option value="all">All environments</option>
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </Select>
            </Field>
            <ChannelTable
              org={org}
              appSlug={appSlug}
              channels={channels.data ?? []}
              releases={releases.data ?? []}
              envFilter={envFilter}
              onOpenHistory={setHistoryChannel}
            />
          </div>
        )}
        <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (channelName.trim()) addChannel.mutate(); }}>
          <Field label="New channel name">
            <Input value={channelName} onChange={(e) => setChannelName(e.target.value)} placeholder="beta" />
          </Field>
          <Button type="submit" disabled={!channelName.trim() || addChannel.isPending}>Add channel</Button>
        </form>
      </Card>

      {historyChannel ? <ChannelHistoryDrawer org={org} appSlug={appSlug} channel={historyChannel} onClose={() => setHistoryChannel(null)} /> : null}

      <Card className="border-red-200">
        <h3 className="font-medium text-red-700">Danger zone</h3>
        <p className="mt-1 text-sm text-slate-500">Deleting the app removes it and its releases. Published objects in RustFS are intentionally not cleaned.</p>
        {!confirmDelete ? (
          <Button variant="danger" className="mt-2" onClick={() => setConfirmDelete(true)}>Delete app</Button>
        ) : (
          <div className="mt-2 flex items-center gap-2">
            <span className="text-sm text-slate-600">Delete this app and all its releases?</span>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" onClick={() => deleteApp.mutate()} disabled={deleteApp.isPending}>Confirm delete</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
