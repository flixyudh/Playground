import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { appService } from '../api/services/apps';
import { formatDateTime } from '../lib/format';
import { Alert, Button, EmptyState, Spinner } from '../components/ui';
import { toApiError } from '../api/client';

const PAGE_SIZE = 50;

// Device inventory (D5): the devices the resolve hot path already upserts,
// now with a read route. Paginated; server scopes every row to this app.
export function DevicesPanel({ org, appSlug }: { org: string; appSlug: string }) {
  const [offset, setOffset] = useState(0);
  const devices = useQuery({
    queryKey: ['devices', org, appSlug, offset],
    queryFn: () => appService.listDevices(org, appSlug, PAGE_SIZE, offset),
  });

  if (devices.isPending) return <Spinner />;
  if (devices.isError) return <Alert>{toApiError(devices.error).message}</Alert>;

  const { devices: rows, total } = devices.data;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium text-slate-900">Devices</h2>
        <span className="text-sm text-slate-500">{total} total</span>
      </div>
      {rows.length === 0 ? (
        <EmptyState
          title="No devices seen yet"
          hint="Devices appear here once a release SDK resolves on this app's device route."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Device</th>
                <th className="px-4 py-2">Platform</th>
                <th className="px-4 py-2">Model</th>
                <th className="px-4 py-2">OS</th>
                <th className="px-4 py-2">Last release</th>
                <th className="px-4 py-2">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} data-testid="device-row" className="border-t border-slate-100">
                  <td className="px-4 py-2 font-mono text-xs">{d.id}</td>
                  <td className="px-4 py-2">{d.platform || '—'}</td>
                  <td className="px-4 py-2">{d.model || '—'}</td>
                  <td className="px-4 py-2">{d.os_version || '—'}</td>
                  <td className="px-4 py-2">{d.last_release_version ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-500">{formatDateTime(d.last_seen_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-between">
        <Button variant="secondary" onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} disabled={offset === 0}>
          Previous
        </Button>
        <Button variant="secondary" onClick={() => setOffset(offset + PAGE_SIZE)} disabled={offset + PAGE_SIZE >= total}>
          Next
        </Button>
      </div>
    </div>
  );
}
