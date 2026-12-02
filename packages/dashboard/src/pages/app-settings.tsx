import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { useAuthStore } from '../stores/auth';
import { canPerform } from '../lib/roles';
import { groupChannelsByEnvironment } from '../lib/environments';
import { RolloutControl } from '../components/RolloutControl';
import { Alert, Button, Card, EmptyState, Field, Input, Spinner } from '../components/ui';
import { toApiError } from '../api/client';

// App settings: device key mint/rotate (shown once), channels, danger zone.
export function AppSettingsPanel({ org, appSlug }: { org: string; appSlug: string }) {
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canManage = role != null && canPerform(role, 'apps.manage');
  const queryClient = useQueryClient();
  const [deviceKey, setDeviceKey] = useState<string | null>(null);
  const [channelName, setChannelName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const channels = useQuery({ queryKey: ['channels', org, appSlug], queryFn: () => appService.listChannels(org, appSlug), enabled: canManage });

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
        <h3 className="font-medium text-slate-900">Channels</h3>
        {channels.isPending ? (
          <Spinner />
        ) : (channels.data ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">No channels — publishing creates the release's channel automatically.</p>
        ) : (
          <div className="mt-2 space-y-3 text-sm">
            {groupChannelsByEnvironment(channels.data ?? []).map((group) => (
              <div key={group.environment ?? 'custom'} data-testid="channel-group">
                <p className="text-xs font-medium uppercase text-slate-500">
                  {group.environment ?? 'Custom channels'}
                </p>
                <ul className="divide-y">
                  {group.channels.map((c) => (
                    <li key={c.id} className="py-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{c.name}</span>
                        <span className="text-xs text-slate-500">{c.target_release_id ? 'targeting a release' : 'no target yet'}</span>
                      </div>
                      <RolloutControl org={org} appSlug={appSlug} channel={c} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
        <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (channelName.trim()) addChannel.mutate(); }}>
          <Field label="New channel name">
            <Input value={channelName} onChange={(e) => setChannelName(e.target.value)} placeholder="beta" />
          </Field>
          <Button type="submit" disabled={!channelName.trim() || addChannel.isPending}>Add channel</Button>
        </form>
      </Card>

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
