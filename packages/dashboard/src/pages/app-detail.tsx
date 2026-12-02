import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { releaseService, uploadArtifact } from '../api/services/releases';
import { AnalyticsPanel } from './analytics';
import { AppSettingsPanel } from './app-settings';
import { useAuthStore } from '../stores/auth';
import { canPerform } from '../lib/roles';
import { formatBytes, formatDateTime } from '../lib/format';
import { Alert, Badge, Button, EmptyState, Modal, Spinner } from '../components/ui';
import { toApiError } from '../api/client';
import type { Channel, Release } from '../api/types';

const APP_TABS = [
  { key: 'releases', label: 'Releases' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'settings', label: 'Settings' },
] as const;

type AppTab = (typeof APP_TABS)[number]['key'];

export function AppDetailPage({ tab }: { tab: AppTab }) {
  const params = useParams();
  const org = params['org'] ?? '';
  const appSlug = params['app'] ?? '';
  const app = useQuery({ queryKey: ['app', org, appSlug], queryFn: () => appService.get(org, appSlug) });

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
      <nav className="flex gap-4 border-b border-slate-200 text-sm">
        {APP_TABS.map((t) => (
          <Link
            key={t.key}
            to={`/${org}/apps/${appSlug}${t.key === 'releases' ? '' : `/${t.key}`}`}
            className={tab === t.key ? 'border-b-2 border-indigo-600 pb-2 font-medium text-indigo-700' : 'pb-2 text-slate-600 hover:text-slate-900'}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'releases' ? <ReleasesPanel org={org} appSlug={appSlug} /> : null}
      {tab === 'analytics' ? <AnalyticsPanel org={org} appSlug={appSlug} /> : null}
      {tab === 'settings' ? <AppSettingsPanel org={org} appSlug={appSlug} /> : null}
    </div>
  );
}

// Releases: table with lifecycle actions gated by the role matrix.
export function ReleasesPanel({ org, appSlug }: { org: string; appSlug: string }) {
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canDraft = role != null && canPerform(role, 'releases.draft');
  const canPublish = role != null && canPerform(role, 'releases.publish');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState<Release | null>(null);
  const [confirmRollback, setConfirmRollback] = useState<Release | null>(null);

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
  const remove = useMutation({
    mutationFn: (id: string) => releaseService.delete(id),
    onSuccess: () => releases.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });

  if (releases.isPending || channels.isPending) return <Spinner />;
  if (releases.isError) return <Alert>{toApiError(releases.error).message}</Alert>;

  const channelByName = new Map<string, Channel>((channels.data ?? []).map((c) => [c.name, c]));
  const channelTarget = (r: Release): string | null => {
    const ch = channelByName.get(r.release_channel);
    return ch?.target_release_id === r.id ? r.release_channel : null;
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium text-slate-900">Releases</h2>
        {canDraft ? <Button onClick={() => setUploading(true)}>Upload release</Button> : null}
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {(releases.data ?? []).length === 0 ? (
        <EmptyState
          title="No releases yet"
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
              {(releases.data ?? []).map((r) => {
                const onChannel = channelTarget(r);
                return (
                  <tr key={r.id} data-testid="release-row" className="border-t border-slate-100">
                    <td className="px-4 py-2 font-mono text-xs">{r.version}</td>
                    <td className="px-4 py-2">{r.platform}</td>
                    <td className="px-4 py-2">{r.runtime}</td>
                    <td className="px-4 py-2"><Badge value={r.status} /></td>
                    <td className="px-4 py-2">{onChannel ? `${onChannel} ★` : r.release_channel}</td>
                    <td className="px-4 py-2 text-slate-500">{formatDateTime(r.published_at ?? r.created_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <div className="flex justify-end gap-1">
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
      await releaseService.completeUpload(created.release.id);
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
