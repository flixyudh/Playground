import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { releaseService, uploadArtifact } from '../api/services/releases';
import { AnalyticsPanel } from './analytics';
import { DevicesPanel } from './devices';
import { AppSettingsPanel } from './app-settings';
import { ENVIRONMENTS, promotedFromVersion } from '../lib/environments';
import { buildLineage } from '../lib/lineage';
import { formatBytes, formatDateTime } from '../lib/format';
import { onEnvironmentChannel, priorReleaseOnChannel, budgetStatus, promoteTargets, sizeDelta, totalBytes } from '../lib/release-metrics';
import { Alert, Badge, Button, EmptyState, Input, Modal, PageHeader, Pill, Select, Spinner } from '../components/ui';
import { CopyButton } from '../components/CopyButton';
import { toApiError } from '../api/client';
import type { Channel, Release } from '../api/types';
import type { Environment } from '../lib/environments';

const APP_TABS = [
  { key: 'releases', label: 'Releases' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'devices', label: 'Devices' },
  { key: 'settings', label: 'Settings' },
] as const;

type AppTab = (typeof APP_TABS)[number]['key'];

// Environment switcher: 'all' preserves the unfiltered view (custom channels
// have no tab of their own); each environment filters releases/analytics.
function EnvironmentSwitcher({ value, onChange }: { value: Environment | 'all'; onChange: (env: Environment | 'all') => void }) {
  const options: (Environment | 'all')[] = ['all', ...ENVIRONMENTS];
  return (
    <div className="flex overflow-hidden rounded-md border border-edge-strong bg-surface text-sm" role="tablist" aria-label="Environment">
      {options.map((env) => (
        <button
          key={env}
          type="button"
          role="tab"
          aria-selected={value === env}
          onClick={() => onChange(env)}
          // overflow-hidden on the container clips the active fill to the
          // group's rounded corners (Replay mx7cfk9r).
          className={`px-3 py-1 ${value === env ? 'bg-accent text-accent-contrast' : 'text-ink-2 hover:bg-surface-2'}`}
        >
          {env === 'all' ? 'All' : env}
        </button>
      ))}
    </div>
  );
}

export function AppDetailPage({ tab }: { tab: AppTab }) {
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const org = params['org'] ?? '';
  const appSlug = params['app'] ?? '';
  const app = useQuery({ queryKey: ['app', org, appSlug], queryFn: () => appService.get(org, appSlug) });
  const envParam = searchParams.get('env');
  const env: Environment | 'all' = envParam === 'staging' || envParam === 'beta' || envParam === 'production' ? envParam : 'all';
  const setEnv = (next: Environment | 'all') => {
    setSearchParams(next === 'all' ? {} : { env: next });
  };

  if (app.isPending) return <Spinner />;
  if (app.isError) return <Alert>{toApiError(app.error).message}</Alert>;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm text-ink-3">
          {app.data.kind} · {app.data.bundle_id || app.data.slug} · min host {app.data.min_host_version}
        </p>
      </header>
      <div className="flex items-center justify-between gap-4">
        <nav className="flex gap-4 border-b border-edge text-sm">
          {APP_TABS.map((t) => (
            <NavLink
              key={t.key}
              to={`/${org}/apps/${appSlug}${t.key === 'releases' ? '' : `/${t.key}`}${env === 'all' ? '' : `?env=${env}`}`}
              className={({ isActive }) =>
                isActive
                  ? 'border-b-2 border-accent pb-2 font-medium text-accent-strong'
                  : 'pb-2 text-ink-2 hover:text-ink'
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
        <EnvironmentSwitcher value={env} onChange={setEnv} />
      </div>
      {tab === 'releases' ? <ReleasesPanel org={org} appSlug={appSlug} env={env} /> : null}
      {tab === 'analytics' ? <AnalyticsPanel org={org} appSlug={appSlug} env={env} /> : null}
      {tab === 'devices' ? <DevicesPanel org={org} appSlug={appSlug} /> : null}
      {tab === 'settings' ? <AppSettingsPanel org={org} appSlug={appSlug} /> : null}
    </div>
  );
}

// Releases: environment-filtered table with lifecycle actions. Promote reuses
// the publish machinery server-side — the same artifact bytes land in a later
// environment's channel.
export function ReleasesPanel({ org, appSlug, env = 'all' }: { org: string; appSlug: string; env?: Environment | 'all' }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState<Release | null>(null);
  const [confirmRollback, setConfirmRollback] = useState<Release | null>(null);
  const [confirmPromote, setConfirmPromote] = useState<Release | null>(null);

  const releases = useQuery({ queryKey: ['releases', org, appSlug], queryFn: () => releaseService.list(org, appSlug) });
  const channels = useQuery({ queryKey: ['channels', org, appSlug], queryFn: () => appService.listChannels(org, appSlug) });

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'publish' | 'rollback' }) =>
      action === 'publish' ? releaseService.publish(id) : releaseService.rollback(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['releases', org, appSlug] });
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
      setConfirmPublish(null);
      setConfirmRollback(null);
    },
    onError: (err) => setError(toApiError(err).message),
  });
  const promote = useMutation({
    mutationFn: ({ id, to }: { id: string; to: string }) => releaseService.promote(org, appSlug, id, to),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['releases', org, appSlug] });
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
      setConfirmPromote(null);
    },
    onError: (err) => setError(toApiError(err).message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => releaseService.delete(id),
    onSuccess: () => releases.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });

  if (releases.isPending || channels.isPending) return <Spinner />;
  if (releases.isError) return <Alert>{toApiError(releases.error).message}</Alert>;

  const all = releases.data ?? [];
  const visible = env === 'all' ? all : all.filter((r) => r.release_channel === env);
  const channelByName = new Map<string, Channel>((channels.data ?? []).map((c) => [c.name, c]));
  const channelTarget = (r: Release): string | null => {
    const ch = channelByName.get(r.release_channel);
    return ch?.target_release_id === r.id ? r.release_channel : null;
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium text-ink">Releases{env === 'all' ? '' : ` · ${env}`}</h2>
        <Button onClick={() => setUploading(true)}>Upload release</Button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {visible.length === 0 ? (
        <EmptyState
          title={env === 'all' ? 'No releases yet' : `No releases on ${env}`}
          hint="Upload a draft: pick the mf-manifest.json plus container/chunk files, then publish it to a channel."
          action={<Button onClick={() => setUploading(true)}>Upload release</Button>}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-edge bg-surface">
          <table className="w-full text-sm">
            <thead className="bg-page text-left text-xs uppercase text-ink-3">
              <tr>
                <th className="px-4 py-2">Version</th>
                <th className="px-4 py-2">Platform</th>
                <th className="px-4 py-2">Runtime</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Channel</th>
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const onChannel = channelTarget(r);
                const provenance = promotedFromVersion(all, r);
                const targets = promoteTargets(r);
                const promoteBlocked = targets.length === 0;
                const promoteTitle = targets.length === 0
                  ? r.status === 'draft' || r.status === 'rolled_back'
                    ? 'Only published releases can be promoted'
                    : 'No later environment to promote to'
                  : '';
                return (
                  <tr key={r.id} data-testid="release-row" className="border-t border-edge">
                    <td className="px-4 py-2 font-mono text-xs">{r.version}</td>
                    <td className="px-4 py-2">{r.platform}</td>
                    <td className="px-4 py-2">{r.runtime}</td>
                    <td className="px-4 py-2"><Badge value={r.status} /></td>
                    <td className="px-4 py-2">
                      {onChannel ? `${onChannel} ★` : r.release_channel}
                      {provenance ? <span data-testid="promoted-from" className="block text-xs text-ink-3">promoted from {provenance}</span> : null}
                    </td>
                    <td className="px-4 py-2 text-ink-3">{formatDateTime(r.published_at ?? r.created_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="secondary" onClick={() => navigate(`/${org}/apps/${appSlug}/releases/${r.id}`)}>Details</Button>
                        {onEnvironmentChannel(r) ? (
                          <Button onClick={() => setConfirmPromote(r)} disabled={promoteBlocked} title={promoteTitle || undefined}>Promote</Button>
                        ) : null}
                        {r.status === 'draft' ? (
                          <Button onClick={() => setConfirmPublish(r)}>Publish</Button>
                        ) : null}
                        {(r.status === 'published' || r.status === 'superseded') && onChannel ? (
                          <Button variant="secondary" onClick={() => setConfirmRollback(r)}>Roll back</Button>
                        ) : null}
                        {r.status === 'draft' ? (
                          <Button variant="danger" onClick={() => remove.mutate(r.id)}>Delete</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {uploading ? <UploadWizard org={org} appSlug={appSlug} onClose={() => setUploading(false)} /> : null}
      {confirmPromote ? (
        <PromoteModal
          release={confirmPromote}
          pending={promote.isPending}
          onClose={() => setConfirmPromote(null)}
          onConfirm={(to) => promote.mutate({ id: confirmPromote.id, to })}
        />
      ) : null}
      {confirmPublish ? (
        <Modal title="Publish release" onClose={() => setConfirmPublish(null)}>
          <p className="text-sm text-ink-2">
            Publish <span className="font-mono">{confirmPublish.version}</span> to channel <strong>{confirmPublish.release_channel}</strong>? Devices on that
            channel will resolve to this version immediately; the previous target is superseded but its files stay servable.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmPublish(null)}>Cancel</Button>
            <Button aria-label="Confirm publish" onClick={() => act.mutate({ id: confirmPublish.id, action: 'publish' })} disabled={act.isPending}>Publish</Button>
          </div>
        </Modal>
      ) : null}
      {confirmRollback ? (
        <Modal title="Roll back release" onClose={() => setConfirmRollback(null)}>
          <p className="text-sm text-ink-2">
            Roll back <span className="font-mono">{confirmRollback.version}</span>? The channel re-points to the previously published release (metadata-only —
            no objects are deleted).
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmRollback(null)}>Cancel</Button>
            <Button variant="danger" aria-label="Confirm rollback" onClick={() => act.mutate({ id: confirmRollback.id, action: 'rollback' })} disabled={act.isPending}>Roll back</Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

// Promote confirmation: offers only the later environments (empty list =
// same-env/backward/non-servable — the button that opened this modal is
// already disabled, this mirrors the server's CanPromote refusals).
function PromoteModal({
  release,
  pending,
  onClose,
  onConfirm,
}: {
  release: Release;
  pending: boolean;
  onClose: () => void;
  onConfirm: (to: string) => void;
}) {
  const targets = promoteTargets(release);
  const [to, setTo] = useState(targets[0] ?? '');
  return (
    <Modal title="Promote release" onClose={onClose}>
      {targets.length === 0 ? (
        <p className="text-sm text-ink-2">This release cannot be promoted (not servable, or no later environment).</p>
      ) : (
        <>
          <p className="text-sm text-ink-2">
            Promote <span className="font-mono">{release.version}</span> from <strong>{release.release_channel}</strong> to{' '}
            {targets.length === 1 ? <strong>{targets[0]}</strong> : (
              <Select aria-label="Target environment" value={to} onChange={(e) => setTo(e.target.value)} wrapperClassName="w-auto">
                {targets.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </Select>
            )}
            ? The target environment's current release is superseded; the same artifacts are served without re-upload.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button data-testid="confirm-promote" onClick={() => onConfirm(to)} disabled={pending || !to}>Confirm promote</Button>
          </div>
        </>
      )}
    </Modal>
  );
}

// Promote lineage strip (D2): renders the promote chain oldest first —
// version + environment badge per hop, timestamps below. Hidden entirely for
// releases with no provenance; a missing promoted-from release shows a
// "chain truncated" note instead of failing the walk.
function LineageStrip({ releases, release }: { releases: Release[]; release: Release }) {
  const chain = buildLineage(releases, release);
  if (!chain) return null;

  return (
    <div data-testid="lineage-strip" className="rounded-md border border-edge bg-page p-3">
      <p className="mb-2 text-xs font-medium uppercase text-ink-3">Promotion lineage</p>
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
        {chain.map((node, i) => (
          <li key={node.release.id} className="flex items-center gap-1">
            {i > 0 ? <span aria-hidden="true" className="text-ink-3">→</span> : null}
            <span className="rounded-md border border-edge bg-surface px-2 py-1">
              <span className="font-mono text-xs">{node.release.version}</span>{' '}
              <Badge value={node.release.release_channel} />
              <span className="block text-xs text-ink-3">{formatDateTime(node.release.published_at ?? node.release.created_at)}</span>
            </span>
          </li>
        ))}
      </ol>
      {chain[0]?.truncated ? (
        <p data-testid="lineage-truncated" className="mt-2 text-xs text-warning">Chain truncated — an earlier promoted-from release is missing.</p>
      ) : null}
    </div>
  );
}

// Release Detail page (release-detail design): the former modal as a real
// route — detail header card with Roll back/Promote, artifact list, metadata
// dl with a copyable SHA-256, and the rollback confirm dialog. LineageStrip,
// size-delta, and the budget banner are preserved features; the per-release
// channel-events timeline is descoped (no per-release event API).
export function ReleaseDetailPage() {
  const params = useParams();
  const navigate = useNavigate();
  const org = params['org'] ?? '';
  const appSlug = params['app'] ?? '';
  const releaseId = params['releaseId'] ?? '';
  const queryClient = useQueryClient();
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [confirmPromote, setConfirmPromote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const releasesResult = useQuery({ queryKey: ['releases', org, appSlug], queryFn: () => releaseService.list(org, appSlug) });
  const releases = releasesResult.data ?? [];
  const release = releases.find((r) => r.id === releaseId) ?? null;

  const detail = useQuery({ queryKey: ['release', releaseId], queryFn: () => releaseService.get(releaseId), enabled: releaseId !== '' });
  // Shares the AppDetailPage app query's cache entry.
  const app = useQuery({ queryKey: ['app', org, appSlug], queryFn: () => appService.get(org, appSlug) });
  const channels = useQuery({ queryKey: ['channels', org, appSlug], queryFn: () => appService.listChannels(org, appSlug) });
  const prior = release ? priorReleaseOnChannel(releases, release) : null;
  const priorDetail = useQuery({
    queryKey: ['release', prior?.id],
    queryFn: () => releaseService.get(prior!.id),
    enabled: prior != null,
  });

  const rollback = useMutation({
    mutationFn: () => releaseService.rollback(releaseId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['releases', org, appSlug] });
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
      setConfirmRollback(false);
    },
    onError: (err) => setError(toApiError(err).message),
  });
  const promote = useMutation({
    mutationFn: (to: string) => releaseService.promote(org, appSlug, releaseId, to),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['releases', org, appSlug] });
      queryClient.invalidateQueries({ queryKey: ['channels', org, appSlug] });
      setConfirmPromote(false);
    },
    onError: (err) => setError(toApiError(err).message),
  });

  // The release list decides existence; the detail query only fills content.
  // A stale/bogus id renders the not-found state even while its own 404 is
  // still in flight.
  if (releasesResult.isPending || app.isPending) return <Spinner />;
  if (releasesResult.isError) return <Alert>{toApiError(releasesResult.error).message}</Alert>;
  if (release == null) {
    return (
      <EmptyState
        title="Release not found"
        hint={`No release ${releaseId} on this app's list — it may have been deleted.`}
        action={<Button variant="secondary" onClick={() => navigate(`/${org}/apps/${appSlug}`)}>Back to releases</Button>}
      />
    );
  }
  if (detail.isPending) return <Spinner />;
  if (detail.isError) return <Alert>{toApiError(detail.error).message}</Alert>;

  const onChannel = (channels.data ?? []).some((c) => c.name === release.release_channel && c.target_release_id === release.id);
  const promotable = onEnvironmentChannel(release) && promoteTargets(release).length > 0;
  const rollbackable = (release.status === 'published' || release.status === 'superseded') && onChannel;
  const provenance = promotedFromVersion(releases, release);
  const d = detail.data;
  if (d == null) return <Spinner />;
  const currentBytes = totalBytes(d.artifacts);
  const budget = app.data?.size_budget_bytes ?? null;
  const overBudget = budget != null && budgetStatus(currentBytes, budget) === 'over';
  const delta = priorDetail.data ? sizeDelta(currentBytes, totalBytes(priorDetail.data.artifacts)) : null;
  const manifestArtifact = d.artifacts.find((a) => a.kind === 'manifest') ?? d.artifacts[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Release ${release.version}`}
        subtitle={
          <span className="inline-flex items-center gap-2">
            <Badge value={release.status} />
            {app.data?.name} · {release.release_channel} channel
          </span>
        }
        action={
          <div className="flex gap-2">
            {rollbackable ? (
              <Button variant="danger-outline" onClick={() => setConfirmRollback(true)}>Roll back</Button>
            ) : null}
            {promotable ? (
              <Button onClick={() => setConfirmPromote(true)}>Promote</Button>
            ) : null}
          </div>
        }
      />
      {error ? <Alert>{error}</Alert> : null}
      {d.release.budget_warning ? (
        <Alert testId="budget-warning">
          Size budget exceeded: published {formatBytes(d.release.budget_warning.actual_bytes)} against a {formatBytes(d.release.budget_warning.budget_bytes)} budget
          {d.release.budget_warning.previous_bytes != null ? ` (previous release: ${formatBytes(d.release.budget_warning.previous_bytes)})` : ''}. Publish succeeded — this release
          is larger than the app's guardrail allows.
        </Alert>
      ) : null}
      {provenance ? (
        <p data-testid="detail-provenance" className="text-body-sm text-ink-2">Promoted from {provenance}</p>
      ) : null}
      <LineageStrip releases={releases} release={release} />

      <section aria-label="Bundle artifact metadata" className="rounded-md border border-edge bg-surface p-6">
        <h3 className="text-base font-semibold text-ink">Bundle artifact metadata</h3>
        <dl className="mt-2 divide-y">
          <MetadataRow label="Platform" value={d.release.platform} />
          <MetadataRow label="Runtime" value={d.release.runtime} />
          <MetadataRow label="Channel" value={d.release.release_channel} mono />
          <MetadataRow label="Published" value={d.release.published_at ? formatDateTime(d.release.published_at) : 'Not published'} />
          <MetadataRow
            label="Integrity SHA-256"
            value={
              manifestArtifact ? (
                <span className="inline-flex items-center gap-2">
                  <code data-testid="release-sha" className="break-all rounded-sm border border-edge bg-surface-2 px-2 py-1 font-mono text-body-sm text-ink-2">
                    {manifestArtifact.sha256}
                  </code>
                  <CopyButton text={manifestArtifact.sha256} label="Copy integrity SHA-256" />
                </span>
              ) : (
                'No artifacts recorded'
              )
            }
          />
          <MetadataRow
            label="Bundle size"
            value={
              <span data-testid="release-size" className="inline-flex items-center gap-2">
                <span className="font-mono text-body-sm tabular-nums">{formatBytes(currentBytes)}</span>
                {budget != null ? (
                  <Pill tone={overBudget ? 'danger' : 'positive'}>{overBudget ? 'over budget' : 'within budget'}</Pill>
                ) : null}
                {delta != null ? (
                  <span data-testid="size-delta" className={delta > 0 ? 'text-danger' : delta < 0 ? 'text-success' : 'text-ink-2'}>
                    ({delta > 0 ? '+' : ''}
                    {formatBytes(delta)} vs {prior?.version})
                  </span>
                ) : null}
              </span>
            }
          />
        </dl>
      </section>

      <section aria-label="Associated artifacts" className="rounded-md border border-edge bg-surface">
        <h3 className="px-6 pt-4 text-base font-semibold text-ink">Associated artifacts ({d.artifacts.length})</h3>
        {d.artifacts.length === 0 ? (
          <p className="px-6 pb-4 text-sm text-ink-3">No artifacts recorded for this release.</p>
        ) : (
          <ul className="mt-2 divide-y" data-testid="artifact-list">
            {d.artifacts.map((a) => (
              <li key={a.id} data-testid="artifact-row" className="flex flex-wrap items-center justify-between gap-2 px-6 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="font-mono text-body-sm break-all text-ink">{a.s3_key.split('/').pop()}</span>
                  <Badge value={a.kind} />
                </div>
                <div className="flex items-center gap-3 text-body-sm text-ink-2">
                  <span className="hidden font-mono sm:inline">{a.sha256.slice(0, 12)}…</span>
                  <span className="font-mono tabular-nums">{formatBytes(a.size_bytes)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {confirmPromote && release ? (
        <PromoteModal
          release={release}
          pending={promote.isPending}
          onClose={() => setConfirmPromote(false)}
          onConfirm={(to) => promote.mutate(to)}
        />
      ) : null}
      {confirmRollback ? (
        <Modal title="Roll back release" onClose={() => setConfirmRollback(false)}>
          <p className="text-sm text-ink-2">
            Roll back <span className="font-mono">{release.version}</span>? The channel re-points to the previously published release (metadata-only —
            no objects are deleted).
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmRollback(false)}>Cancel</Button>
            <Button variant="danger" aria-label="Confirm rollback" onClick={() => rollback.mutate()} disabled={rollback.isPending}>Roll back</Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

// One dl row of the metadata card: label left, value right.
function MetadataRow({ label, value, mono = false }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-sm font-medium text-ink-2">{label}</dt>
      <dd className={`text-right text-sm text-ink ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

interface PickedFile {
  file: File;
  kind: 'manifest' | 'container' | 'chunk' | 'asset';
}

// Draft → presigned PUTs (with per-file progress) → complete-upload → publish.
function UploadWizard({ org, appSlug, onClose }: { org: string; appSlug: string; onClose: () => void }) {
  const [version, setVersion] = useState('');
  const [platform, setPlatform] = useState<'ios' | 'android'>('ios');
  const [runtime, setRuntime] = useState<'jsc' | 'hermes'>('hermes');
  const [channel, setChannel] = useState('production');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [progress, setProgress] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'form' | 'uploading' | 'completing' | 'done'>('form');
  const queryClient = useQueryClient();

  const addFile = (kind: PickedFile['kind'], list: FileList | null) => {
    if (!list) return;
    const picked: PickedFile[] = [...list].map((file) => ({ file, kind }));
    setFiles((prev) => [...prev.filter((p) => p.kind !== kind || kind !== 'manifest'), ...picked]);
  };

  const start = async () => {
    if (files.length === 0) {
      setError('Pick at least the mf-manifest.json file.');
      return;
    }
    if (!files.some((f) => f.kind === 'manifest')) {
      setError('One file must be marked as the manifest (mf-manifest.json).');
      return;
    }
    setError(null);
    setPhase('uploading');
    try {
      const created = await releaseService.create(org, appSlug, {
        version,
        platform,
        runtime,
        channel: channel || undefined,
        artifacts: files.map((f) => ({ filename: f.file.name, kind: f.kind, size_bytes: f.file.size })),
      });
      setProgress(new Array(created.artifacts.length).fill(0));
      for (const [idx, art] of created.artifacts.entries()) {
        const picked = files.find((f) => f.file.name === art.s3_key.split('/').pop());
        const file = picked?.file ?? files[idx]?.file;
        if (!file) throw new Error(`missing local file for ${art.s3_key}`);
        await uploadArtifact(art.upload_url, file, (fraction) =>
          setProgress((prev) => prev.map((p, i) => (i === idx ? fraction : p))),
        );
      }
      setPhase('completing');
      await releaseService.completeUpload(created.id);
      setPhase('done');
      queryClient.invalidateQueries({ queryKey: ['releases', org, appSlug] });
    } catch (err) {
      setError(toApiError(err).message);
      setPhase('form');
    }
  };

  const busy = phase === 'uploading' || phase === 'completing';

  return (
    <Modal title="Upload release draft" onClose={onClose}>
      <div className="space-y-4">
        {error ? <Alert>{error}</Alert> : null}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-2">Version</span>
            <Input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="2026.12.02-1" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-2">Channel</span>
            <Input value={channel} onChange={(e) => setChannel(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-2">Platform</span>
            <Select value={platform} onChange={(e) => setPlatform(e.target.value as 'ios' | 'android')}>
              <option value="ios">ios</option>
              <option value="android">android</option>
            </Select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink-2">Runtime</span>
            <Select value={runtime} onChange={(e) => setRuntime(e.target.value as 'jsc' | 'hermes')}>
              <option value="hermes">hermes</option>
              <option value="jsc">jsc</option>
            </Select>
          </label>
        </div>
        <div className="space-y-2 text-sm">
          {(['manifest', 'container', 'chunk'] as const).map((kind) => {
            const chosen = files.filter((f) => f.kind === kind).map((f) => f.file.name);
            return (
              <div key={kind}>
                <label
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-sm border border-dashed bg-surface-2 px-3 py-2 ${chosen.length > 0 ? 'border-accent' : 'border-edge-strong hover:border-accent-edge'}`}
                >
                  <span className="text-xs text-ink-2">{kind === 'manifest' ? 'mf-manifest.json (required)' : `${kind} files (optional)`}</span>
                  <span className="truncate font-mono text-xs text-ink">{chosen.length > 0 ? chosen.join(', ') : 'Choose files…'}</span>
                  <input type="file" multiple onChange={(e) => addFile(kind, e.target.files)} disabled={busy} className="sr-only" />
                </label>
              </div>
            );
          })}
        </div>
        {files.length > 0 ? (
          <ul className="text-xs text-ink-2">
            {files.map((f, i) => (
              <li key={`${f.file.name}-${i}`} className="flex items-center justify-between py-0.5">
                <span>{f.file.name} <Badge value={f.kind} /></span>
                <span>{formatBytes(f.file.size)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {phase === 'uploading' ? (
          <div className="space-y-1">
            {progress.map((p, i) => (
              <div key={i} className="h-2 w-full rounded bg-surface-2">
                <div className="h-2 rounded bg-accent" style={{ width: `${Math.round(p * 100)}%` }} />
              </div>
            ))}
            <p className="text-xs text-ink-3">Uploading {progress.length} artifact(s) via presigned PUT…</p>
          </div>
        ) : null}
        {phase === 'completing' ? <p className="text-sm text-ink-3">Verifying artifacts in storage…</p> : null}
        {phase === 'done' ? <Alert tone="success">Draft uploaded and verified. Publish it when ready.</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{phase === 'done' ? 'Close' : 'Cancel'}</Button>
          {phase !== 'done' ? <Button onClick={start} disabled={busy}>{busy ? 'Working…' : 'Upload draft'}</Button> : null}
        </div>
      </div>
    </Modal>
  );
}
