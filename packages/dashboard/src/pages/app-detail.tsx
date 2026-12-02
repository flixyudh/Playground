import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { releaseService, uploadArtifact } from '../api/services/releases';
import { AnalyticsPanel } from './analytics';
import { DevicesPanel } from './devices';
import { AppSettingsPanel } from './app-settings';
import { useAuthStore } from '../stores/auth';
import { canPerform } from '../lib/roles';
import { ENVIRONMENTS, promotedFromVersion } from '../lib/environments';
import { buildLineage } from '../lib/lineage';
import { formatBytes, formatDateTime } from '../lib/format';
import { onEnvironmentChannel, priorReleaseOnChannel, budgetStatus, promoteTargets, sizeDelta, totalBytes } from '../lib/release-metrics';
import { Alert, Badge, Button, EmptyState, Modal, Spinner } from '../components/ui';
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
    <div className="flex rounded-md border border-slate-300 bg-white text-sm" role="tablist" aria-label="Environment">
      {options.map((env) => (
        <button
          key={env}
          type="button"
          role="tab"
          aria-selected={value === env}
          onClick={() => onChange(env)}
          className={`px-3 py-1 ${value === env ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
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
        <p className="text-sm text-slate-500">
          <Link to={`/${org}/apps`} className="hover:underline">Apps</Link> / {app.data.name}
        </p>
        <h1 className="text-xl font-semibold text-slate-900">{app.data.name}</h1>
        <p className="text-xs text-slate-500">{app.data.kind} · {app.data.bundle_id || app.data.slug} · min host {app.data.min_host_version}</p>
      </header>
      <div className="flex items-center justify-between gap-4">
        <nav className="flex gap-4 border-b border-slate-200 text-sm">
          {APP_TABS.map((t) => (
            <Link
              key={t.key}
              to={`/${org}/apps/${appSlug}${t.key === 'releases' ? '' : `/${t.key}`}${env === 'all' ? '' : `?env=${env}`}`}
              className={tab === t.key ? 'border-b-2 border-indigo-600 pb-2 font-medium text-indigo-700' : 'pb-2 text-slate-600 hover:text-slate-900'}
            >
              {t.label}
            </Link>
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

// Releases: environment-filtered table with lifecycle actions gated by the
// role matrix. Promote reuses the publish machinery server-side — the same
// artifact bytes land in a later environment's channel.
export function ReleasesPanel({ org, appSlug, env = 'all' }: { org: string; appSlug: string; env?: Environment | 'all' }) {
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canDraft = role != null && canPerform(role, 'releases.draft');
  const canPublish = role != null && canPerform(role, 'releases.publish');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState<Release | null>(null);
  const [confirmRollback, setConfirmRollback] = useState<Release | null>(null);
  const [confirmPromote, setConfirmPromote] = useState<Release | null>(null);
  const [detail, setDetail] = useState<Release | null>(null);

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
        <h2 className="text-lg font-medium text-slate-900">Releases{env === 'all' ? '' : ` · ${env}`}</h2>
        {canDraft ? <Button onClick={() => setUploading(true)}>Upload release</Button> : null}
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {visible.length === 0 ? (
        <EmptyState
          title={env === 'all' ? 'No releases yet' : `No releases on ${env}`}
          hint={canDraft ? 'Upload a draft: pick the mf-manifest.json plus container/chunk files, then publish it to a channel.' : 'No releases — drafts appear here once uploaded.'}
          action={canDraft ? <Button onClick={() => setUploading(true)}>Upload release</Button> : undefined}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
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
                const promoteBlocked = !canPublish || targets.length === 0;
                const promoteTitle = !canPublish
                  ? 'Requires the publish role'
                  : targets.length === 0
                    ? r.status === 'draft' || r.status === 'rolled_back'
                      ? 'Only published releases can be promoted'
                      : 'No later environment to promote to'
                    : '';
                return (
                  <tr key={r.id} data-testid="release-row" className="border-t border-slate-100">
                    <td className="px-4 py-2 font-mono text-xs">{r.version}</td>
                    <td className="px-4 py-2">{r.platform}</td>
                    <td className="px-4 py-2">{r.runtime}</td>
                    <td className="px-4 py-2"><Badge value={r.status} /></td>
                    <td className="px-4 py-2">
                      {onChannel ? `${onChannel} ★` : r.release_channel}
                      {provenance ? <span data-testid="promoted-from" className="block text-xs text-slate-500">promoted from {provenance}</span> : null}
                    </td>
                    <td className="px-4 py-2 text-slate-500">{formatDateTime(r.published_at ?? r.created_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="secondary" onClick={() => setDetail(r)}>Details</Button>
                        {onEnvironmentChannel(r) ? (
                          <Button onClick={() => setConfirmPromote(r)} disabled={promoteBlocked} title={promoteTitle || undefined}>Promote</Button>
                        ) : null}
                        {r.status === 'draft' && canPublish ? (
                          <Button onClick={() => setConfirmPublish(r)}>Publish</Button>
                        ) : null}
                        {(r.status === 'published' || r.status === 'superseded') && canPublish && onChannel ? (
                          <Button variant="secondary" onClick={() => setConfirmRollback(r)}>Roll back</Button>
                        ) : null}
                        {r.status === 'draft' && canPublish ? (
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
      {uploading && canDraft ? <UploadWizard org={org} appSlug={appSlug} onClose={() => setUploading(false)} /> : null}
      {confirmPromote ? (
        <PromoteModal
          release={confirmPromote}
          pending={promote.isPending}
          onClose={() => setConfirmPromote(null)}
          onConfirm={(to) => promote.mutate({ id: confirmPromote.id, to })}
        />
      ) : null}
      {detail ? <ReleaseDetailModal release={detail} releases={all} org={org} appSlug={appSlug} onClose={() => setDetail(null)} /> : null}
      {confirmPublish ? (
        <Modal title="Publish release" onClose={() => setConfirmPublish(null)}>
          <p className="text-sm text-slate-600">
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
          <p className="text-sm text-slate-600">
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
        <p className="text-sm text-slate-600">This release cannot be promoted (not servable, or no later environment).</p>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            Promote <span className="font-mono">{release.version}</span> from <strong>{release.release_channel}</strong> to{' '}
            {targets.length === 1 ? <strong>{targets[0]}</strong> : (
              <select aria-label="Target environment" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border border-slate-300 px-2 py-1">
                {targets.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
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
    <div data-testid="lineage-strip" className="rounded-md border border-slate-200 bg-slate-50 p-3">
      <p className="mb-2 text-xs font-medium uppercase text-slate-500">Promotion lineage</p>
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
        {chain.map((node, i) => (
          <li key={node.release.id} className="flex items-center gap-1">
            {i > 0 ? <span aria-hidden="true" className="text-slate-400">→</span> : null}
            <span className="rounded-md border border-slate-200 bg-white px-2 py-1">
              <span className="font-mono text-xs">{node.release.version}</span>{' '}
              <Badge value={node.release.release_channel} />
              <span className="block text-xs text-slate-500">{formatDateTime(node.release.published_at ?? node.release.created_at)}</span>
            </span>
          </li>
        ))}
      </ol>
      {chain[0]?.truncated ? (
        <p data-testid="lineage-truncated" className="mt-2 text-xs text-amber-700">Chain truncated — an earlier promoted-from release is missing.</p>
      ) : null}
    </div>
  );
}

// Release detail (D2/D3): artifact list with sha256/size/kind from
// GET /releases/:id, total size and delta vs the prior release on the
// same channel, plus the warn-only budget outcome: a banner when the
// release was published over the app's size budget, and a live
// size-vs-budget indicator whenever a budget exists.
function ReleaseDetailModal({ release, releases, org, appSlug, onClose }: { release: Release; releases: Release[]; org: string; appSlug: string; onClose: () => void }) {
  const detail = useQuery({ queryKey: ['release', release.id], queryFn: () => releaseService.get(release.id) });
  // Shares the AppDetailPage app query's cache entry.
  const app = useQuery({ queryKey: ['app', org, appSlug], queryFn: () => appService.get(org, appSlug) });
  const prior = priorReleaseOnChannel(releases, release);
  const priorDetail = useQuery({
    queryKey: ['release', prior?.id],
    queryFn: () => releaseService.get(prior!.id),
    enabled: prior != null,
  });
  const provenance = promotedFromVersion(releases, release);
  const currentBytes = detail.data ? totalBytes(detail.data.artifacts) : null;
  const delta = currentBytes != null && priorDetail.data ? sizeDelta(currentBytes, totalBytes(priorDetail.data.artifacts)) : null;
  const warning = detail.data?.release.budget_warning ?? null;
  const budget = app.data?.size_budget_bytes ?? null;
  const overBudget = currentBytes != null && budget != null && budgetStatus(currentBytes, budget) === 'over';

  return (
    <Modal title={`Release ${release.version}`} onClose={onClose}>
      {detail.isPending ? <Spinner /> : null}
      {detail.isError ? <Alert>{toApiError(detail.error).message}</Alert> : null}
      {detail.data ? (
        <div className="space-y-3 text-sm">
          {warning ? (
            <Alert testId="budget-warning">
              Size budget exceeded: published {formatBytes(warning.actual_bytes)} against a {formatBytes(warning.budget_bytes)} budget
              {warning.previous_bytes != null ? ` (previous release: ${formatBytes(warning.previous_bytes)})` : ''}. Publish succeeded — this release
              is larger than the app's guardrail allows.
            </Alert>
          ) : null}
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-600">
            <span>Status: {detail.data.release.status}</span>
            <span>Channel: {detail.data.release.release_channel}</span>
            <span>Platform: {detail.data.release.platform}</span>
            <span>Runtime: {detail.data.release.runtime}</span>
          </div>
          {provenance ? (
            <p data-testid="detail-provenance" className="text-xs text-slate-500">Promoted from {provenance}</p>
          ) : null}
          <LineageStrip releases={releases} release={detail.data.release} />
          <p className="font-medium text-slate-900">
            Artifacts ({detail.data.artifacts.length})
            {currentBytes != null ? ` · total ${formatBytes(currentBytes)}` : ''}
            {currentBytes != null && budget != null ? (
              <span data-testid="budget-indicator" className={overBudget ? ' text-red-600' : ' text-green-700'}>
                {' '}· {overBudget ? 'over' : 'within'} budget ({formatBytes(currentBytes)} of {formatBytes(budget)})
              </span>
            ) : null}
            {delta != null ? (
              <span data-testid="size-delta" className={delta > 0 ? ' text-red-600' : delta < 0 ? ' text-green-700' : ''}>
                {' '}({delta > 0 ? '+' : ''}{formatBytes(delta)} vs {prior?.version})
              </span>
            ) : null}
          </p>
          {detail.data.artifacts.length === 0 ? (
            <p className="text-slate-500">No artifacts recorded for this release.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-left uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">File</th>
                    <th className="px-3 py-2">Kind</th>
                    <th className="px-3 py-2">sha256</th>
                    <th className="px-3 py-2">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.artifacts.map((a) => (
                    <tr key={a.id} data-testid="artifact-row" className="border-t border-slate-100">
                      <td className="px-3 py-2 font-mono break-all">{a.s3_key.split('/').pop()}</td>
                      <td className="px-3 py-2"><Badge value={a.kind} /></td>
                      <td className="px-3 py-2 font-mono break-all text-slate-500">{a.sha256}</td>
                      <td className="px-3 py-2">{formatBytes(a.size_bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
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
            <span className="mb-1 block font-medium text-slate-700">Version</span>
            <input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="2026.12.02-1" className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Channel</span>
            <input value={channel} onChange={(e) => setChannel(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Platform</span>
            <select value={platform} onChange={(e) => setPlatform(e.target.value as 'ios' | 'android')} className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm">
              <option value="ios">ios</option>
              <option value="android">android</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Runtime</span>
            <select value={runtime} onChange={(e) => setRuntime(e.target.value as 'jsc' | 'hermes')} className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm">
              <option value="hermes">hermes</option>
              <option value="jsc">jsc</option>
            </select>
          </label>
        </div>
        <div className="space-y-2 text-sm">
          {(['manifest', 'container', 'chunk'] as const).map((kind) => (
            <div key={kind}>
              <label className="flex items-center gap-2 rounded-md border border-dashed border-slate-300 px-3 py-2">
                <input type="file" multiple onChange={(e) => addFile(kind, e.target.files)} disabled={busy} />
                <span className="text-xs text-slate-500">{kind === 'manifest' ? 'mf-manifest.json (required)' : `${kind} files (optional)`}</span>
              </label>
            </div>
          ))}
        </div>
        {files.length > 0 ? (
          <ul className="text-xs text-slate-600">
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
              <div key={i} className="h-2 w-full rounded bg-slate-100">
                <div className="h-2 rounded bg-indigo-600" style={{ width: `${Math.round(p * 100)}%` }} />
              </div>
            ))}
            <p className="text-xs text-slate-500">Uploading {progress.length} artifact(s) via presigned PUT…</p>
          </div>
        ) : null}
        {phase === 'completing' ? <p className="text-sm text-slate-500">Verifying artifacts in storage…</p> : null}
        {phase === 'done' ? <Alert tone="success">Draft uploaded and verified. Publish it when ready.</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{phase === 'done' ? 'Close' : 'Cancel'}</Button>
          {phase !== 'done' ? <Button onClick={start} disabled={busy}>{busy ? 'Working…' : 'Upload draft'}</Button> : null}
        </div>
      </div>
    </Modal>
  );
}
