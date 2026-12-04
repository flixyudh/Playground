import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { channelService } from '../api/services/channels';
import { appService } from '../api/services/apps';
import { useParamsSlug } from './org';
import { ENVIRONMENTS, isEnvironment, type Environment } from '../lib/environments';
import { Alert, Button, EmptyState, Field, FilterChipGroup, Input, Modal, Pill, Select, Spinner } from '../components/ui';
import { toApiError } from '../api/client';
import type { OrgChannel } from '../api/types';

// Pure: environment filter over the org's channels. 'all' keeps everything;
// an environment keeps only that app's reserved channel of the same name.
// Exported for tests.
export function filterOrgChannels(rows: OrgChannel[], filter: Environment | 'all'): OrgChannel[] {
  if (filter === 'all') return rows;
  return rows.filter((r) => r.name === filter);
}

// Pure: case-insensitive client-side search over channel name, owning-app
// name/slug, and target version. Exported for tests.
export function searchOrgChannels(rows: OrgChannel[], query: string): OrgChannel[] {
  const q = query.trim().toLowerCase();
  if (q === '') return rows;
  return rows.filter(
    (r) =>
      r.name.toLowerCase().includes(q) ||
      r.app.name.toLowerCase().includes(q) ||
      r.app.slug.toLowerCase().includes(q) ||
      (r.target_version?.toLowerCase().includes(q) ?? false),
  );
}

// Pure: rollout bar fill color — accent at full, warning for a staged
// partial rollout, dim ink at 0 (nothing resolves yet). Exported for tests.
export function rolloutBarTone(percentage: number): string {
  if (percentage >= 100) return 'bg-accent';
  if (percentage > 0) return 'bg-warning';
  return 'bg-ink-2';
}

// Design table row: mono channel slug, owning app link, environment pill,
// rollout progress bar with mono readout, and the current (target) release.
function OrgChannelRow({ channel, org }: { channel: OrgChannel; org: string }) {
  const env = isEnvironment(channel.name) ? channel.name : null;
  return (
    <tr data-testid="org-channel-row" className="transition-colors duration-state-change hover:bg-surface-2 motion-reduce:transition-none">
      <td className="px-6 py-4">
        <span className="font-mono text-body-sm font-medium text-ink">{channel.name}</span>
        <Link to={`/${org}/apps/${channel.app.slug}`} className="mt-0.5 block text-body-sm text-ink-2 hover:text-ink">
          {channel.app.name}
        </Link>
      </td>
      <td className="px-6 py-4">
        {env ? <Pill tone="neutral">{env}</Pill> : <Pill tone="positive">custom</Pill>}
      </td>
      <td className="px-6 py-4">
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`Rollout ${channel.rollout_percentage}%`}>
            <div className={`h-full ${rolloutBarTone(channel.rollout_percentage)}`} style={{ width: `${channel.rollout_percentage}%` }} />
          </div>
          <span className="font-mono text-xs tabular-nums text-ink">{channel.rollout_percentage}%</span>
        </div>
      </td>
      <td className="px-6 py-4">
        {channel.target_version ? (
          <span className="font-mono text-body-sm tabular-nums text-ink">{channel.target_version}</span>
        ) : (
          <span className="text-body-sm text-ink-2">no target yet</span>
        )}
      </td>
    </tr>
  );
}

// Top-level Channels page: one org-wide table across every app, per the
// design's channels.html. Read-only view — per-app channel management
// (rollout control, history drawer) stays in app settings.
export function OrgChannelsPage() {
  const org = useParamsSlug();
  const [envFilter, setEnvFilter] = useState<Environment | 'all'>('all');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const channels = useQuery({ queryKey: ['channels', org, 'all'], queryFn: () => channelService.listByOrg(org) });

  const rows = useMemo(() => {
    const all = channels.data ?? [];
    return searchOrgChannels(filterOrgChannels(all, envFilter), search);
  }, [channels.data, envFilter, search]);

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-headline-lg text-ink">Channels</h2>
          <p className="text-sm text-ink-2">Route Re.Pack bundle releases to devices across production and staging environments.</p>
        </div>
        <Button data-testid="create-channel" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Create Channel
        </Button>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <FilterChipGroup<Environment | 'all'>
          groupLabel="Filter channels by environment"
          value={envFilter}
          onChange={setEnvFilter}
          options={[
            { value: 'all', label: 'All Environments' },
            ...ENVIRONMENTS.map((env) => ({ value: env, label: env })),
          ]}
        />
        <label className="relative flex w-80 items-center">
          <span className="sr-only">Search channels</span>
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-2" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Search channels"
            placeholder="Search channels, apps, or versions"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>

      {channels.isPending ? (
        <Spinner label="Loading channels" />
      ) : channels.isError ? (
        <Alert>{toApiError(channels.error).message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState
          title={search !== '' || envFilter !== 'all' ? 'No channels match' : 'No channels yet'}
          hint={
            search !== '' || envFilter !== 'all'
              ? 'Adjust the environment filter or search to see more channels.'
              : 'Channels are created per app — every app starts with staging, beta, and production.'
          }
          action={search === '' && envFilter === 'all' ? <Button onClick={() => setCreateOpen(true)}>Create Channel</Button> : undefined}
        />
      ) : (
        <section className="overflow-hidden rounded-md border border-edge bg-surface">
          {/* Same scrollable inner wrapper as DesignTable (W2): the Rollout
              column stays reachable at 375px instead of clipping
              (Replay mx7d2o04). */}
          <div className="overflow-x-auto">
            <table className="w-full text-left" data-testid="org-channels-table">
              <thead className="border-b border-edge bg-surface-2">
                <tr>
                  <th scope="col" className="px-6 py-3 text-xs font-medium text-ink-2">Channel</th>
                  <th scope="col" className="px-6 py-3 text-xs font-medium text-ink-2">Environment</th>
                  <th scope="col" className="px-6 py-3 text-xs font-medium text-ink-2">Rollout</th>
                  <th scope="col" className="px-6 py-3 text-xs font-medium text-ink-2">Current Release</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {rows.map((channel) => (
                  <OrgChannelRow key={channel.id} channel={channel} org={org} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {createOpen ? <CreateChannelDialog org={org} onClose={() => setCreateOpen(false)} /> : null}
    </div>
  );
}

// Create-channel dialog per the design: slug + owning app, then the same
// per-app create endpoint app settings uses. Reserved environment names are
// rejected server-side (every app already has them).
function CreateChannelDialog({ org, onClose }: { org: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [appSlug, setAppSlug] = useState('');
  const [error, setError] = useState<string | null>(null);

  const apps = useQuery({ queryKey: ['apps', org], queryFn: () => appService.list(org) });
  const create = useMutation({
    mutationFn: () => appService.createChannel(org, appSlug, name.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['channels', org, 'all'] });
      onClose();
    },
    onError: (err) => setError(toApiError(err).message),
  });

  const appList = apps.data ?? [];
  const canSubmit = name.trim() !== '' && appSlug !== '' && !create.isPending;

  return (
    <Modal title="Create Channel" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) create.mutate();
        }}
      >
        {error ? <Alert>{error}</Alert> : null}
        <Field label="Channel slug">
          <Input data-testid="channel-name-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. canary-ios" className="font-mono" />
        </Field>
        <Field label="App">
          <SelectApp appSlug={appSlug} onPick={setAppSlug} apps={appList} />
        </Field>
        <div className="flex items-center justify-end gap-2 border-t border-edge pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" data-testid="channel-create-submit" disabled={!canSubmit}>
            {create.isPending ? 'Creating…' : 'Create Channel'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SelectApp({ appSlug, onPick, apps }: { appSlug: string; onPick: (slug: string) => void; apps: { slug: string; name: string }[] }) {
  if (apps.length === 0) {
    return <p className="text-sm text-ink-2">Register an app first — channels belong to apps.</p>;
  }
  return (
    <Select data-testid="channel-app-select" aria-label="Owning app" value={appSlug} onChange={(e) => onPick(e.target.value)}>
      <option value="" disabled>
        Choose an app…
      </option>
      {apps.map((a) => (
        <option key={a.slug} value={a.slug}>
          {a.name}
        </option>
      ))}
    </Select>
  );
}
