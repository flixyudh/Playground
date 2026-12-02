import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appService, type CreateAppInput } from '../api/services/apps';
import { useParamsSlug } from './org';
import { useAuthStore } from '../stores/auth';
import { canPerform } from '../lib/roles';
import { Alert, Button, Card, EmptyState, Field, Input, Modal, Select, Spinner } from '../components/ui';
import { toApiError } from '../api/client';

export function AppsListPage() {
  const org = useParamsSlug();
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canCreate = role != null && canPerform(role, 'apps.manage');
  const [creating, setCreating] = useState(false);

  const apps = useQuery({ queryKey: ['apps', org], queryFn: () => appService.list(org) });

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">Apps</h1>
        {canCreate ? <Button onClick={() => setCreating(true)}>Register app</Button> : null}
      </header>
      {apps.isPending ? (
        <Spinner />
      ) : apps.isError ? (
        <Alert>{toApiError(apps.error).message}</Alert>
      ) : (apps.data ?? []).length === 0 ? (
        <EmptyState
          title="No apps registered"
          hint={canCreate ? 'Register a host (consumer) or mini (federated remote) app to start uploading releases.' : 'No apps yet — ask an admin to register one.'}
          action={canCreate ? <Button onClick={() => setCreating(true)}>Register app</Button> : undefined}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(apps.data ?? []).map((app) => (
            <Link key={app.id} to={`/${org}/apps/${app.slug}`}>
              <Card className="h-full transition-colors hover:border-indigo-400">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-slate-900">{app.name}</p>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{app.kind}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{app.bundle_id || app.slug} · min host {app.min_host_version}</p>
              </Card>
            </Link>
          ))}
        </div>
      )}
      {creating ? <CreateAppModal org={org} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function CreateAppModal({ org, onClose }: { org: string; onClose: () => void }) {
  const [form, setForm] = useState<CreateAppInput>({ name: '', kind: 'mini' });
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const create = useMutation({
    mutationFn: () => appService.create(org, form),
    onSuccess: (app) => {
      queryClient.invalidateQueries({ queryKey: ['apps', org] });
      navigate(`/${org}/apps/${app.slug}`);
    },
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <Modal title="Register app" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.name.trim()) {
            setError('Name is required.');
            return;
          }
          create.mutate();
        }}
      >
        {error ? <Alert>{error}</Alert> : null}
        <Field label="Name">
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Kind">
          <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as CreateAppInput['kind'] })}>
            <option value="mini">mini — federated remote</option>
            <option value="host">host — consumes minis</option>
          </Select>
        </Field>
        <Field label="Bundle ID (optional)">
          <Input value={form.bundle_id ?? ''} onChange={(e) => setForm({ ...form, bundle_id: e.target.value })} placeholder="com.acme.checkout" />
        </Field>
        <Field label="Min host version (optional)">
          <Input value={form.min_host_version ?? ''} onChange={(e) => setForm({ ...form, min_host_version: e.target.value })} placeholder="0.0.0" />
        </Field>
        <Button type="submit" className="w-full" disabled={create.isPending}>{create.isPending ? 'Registering…' : 'Register'}</Button>
      </form>
    </Modal>
  );
}
