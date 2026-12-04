import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus } from 'lucide-react';
import { appService, type CreateAppInput } from '../api/services/apps';
import { releaseService } from '../api/services/releases';
import { useParamsSlug } from './org';
import { latestServableVersion } from '../lib/release-metrics';
import { initialsOf } from '../components/AppShell';
import { Alert, Avatar, avatarTone, Button, DesignTable, EmptyState, Field, Input, PageHeader, Pill, Select, Spinner, Td } from '../components/ui';
import { toApiError } from '../api/client';
import type { App, Release } from '../api/types';

export function AppsListPage() {
  const org = useParamsSlug();
  const apps = useQuery({ queryKey: ['apps', org], queryFn: () => appService.list(org) });
  const list = apps.data ?? [];

  // Latest Version derives client-side from each app's releases (the apps
  // table has no version column server-side). Per-app queries reuse the
  // ['releases', org, slug] cache the app detail page fills.
  const releaseQueries = useQueries({
    queries: list.map((app) => ({
      queryKey: ['releases', org, app.slug],
      queryFn: () => releaseService.list(org, app.slug),
    })),
  });

  if (apps.isPending) return <Spinner />;
  if (apps.isError) return <Alert>{toApiError(apps.error).message}</Alert>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Apps"
        subtitle="Manage host containers and federated mini app remotes."
        action={
          <Link
            to={`/${org}/apps/new`}
            className="inline-flex items-center gap-2 rounded-sm bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast transition-opacity duration-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Register app
          </Link>
        }
      />
      {list.length === 0 ? (
        <EmptyState
          title="No apps registered"
          hint="Register a host (consumer) or mini (federated remote) app to start uploading releases."
          action={
            <Link to={`/${org}/apps/new`}>
              <Button>Register app</Button>
            </Link>
          }
        />
      ) : (
        <DesignTable headers={['App name', 'Type', 'Bundle ID', 'Min host version', 'Latest version']} ariaLabel="Apps">
          {list.map((app, i) => {
            const releases = releaseQueries[i]?.data as Release[] | undefined;
            return (
              <tr key={app.id} data-testid="app-row" className="transition-colors duration-state-change hover:bg-surface-2 motion-reduce:transition-none">
                <Td>
                  <Link to={`/${org}/apps/${app.slug}`} className="flex items-center gap-2">
                    <Avatar initials={initialsOf(app.bundle_id || app.slug)} tone={avatarTone(i)} shape="square" />
                    <span className="text-title-md text-ink">{app.name}</span>
                  </Link>
                </Td>
                <Td>
                  <Pill tone={app.kind === 'host' ? 'positive' : 'neutral'}>{app.kind === 'host' ? 'Host app' : 'Mini app'}</Pill>
                </Td>
                {/* Bundle identity was registered at app creation but never
                    surfaced (Replay mx7cjym5). */}
                <Td className="font-mono text-mono-md text-ink">
                  {app.bundle_id ? <span data-testid="bundle-id">{app.bundle_id}</span> : <span className="text-ink-3">—</span>}
                </Td>
                <Td className="font-mono text-mono-md tabular-nums text-ink">
                  {app.min_host_version ? <span data-testid="min-host-version">{app.min_host_version}</span> : <span className="text-ink-3">—</span>}
                </Td>
                <Td className="font-mono text-mono-md tabular-nums text-ink">
                  {releaseQueries[i]?.isPending ? (
                    <span className="text-ink-3">…</span>
                  ) : (
                    <span data-testid="latest-version">{latestServableVersion(releases ?? []) ? `v${latestServableVersion(releases ?? [])}` : '—'}</span>
                  )}
                </Td>
              </tr>
            );
          })}
        </DesignTable>
      )}
    </div>
  );
}

const REGISTER_SUCCESS_REDIRECT_MS = 1200;

// Register App (register-app design): a dedicated centered page instead of a
// modal. Keeps the real fields the design omits (bundle ID, min host
// version); the design's platform checkboxes and repository URL are descoped
// — apps have no such fields.
export function RegisterAppPage() {
  const org = useParamsSlug();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<CreateAppInput>({ name: '', kind: 'mini' });
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<App | null>(null);
  const redirectTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimer.current !== null) window.clearTimeout(redirectTimer.current);
    };
  }, []);

  const create = useMutation({
    mutationFn: () => appService.create(org, form),
    onSuccess: (app) => {
      queryClient.invalidateQueries({ queryKey: ['apps', org] });
      setCreated(app);
      // Success banner first (the design's confirmation), then the redirect
      // the modal flow performed immediately.
      redirectTimer.current = window.setTimeout(() => navigate(`/${org}/apps/${app.slug}`), REGISTER_SUCCESS_REDIRECT_MS);
    },
    onError: (err) => setError(toApiError(err).message),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.name.trim()) {
      setError('Name is required.');
      return;
    }
    create.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col">
      <section className="flex flex-col gap-6 rounded-md border border-edge bg-surface p-8">
        <div className="flex flex-col gap-1 border-b border-edge pb-4">
          <h2 className="text-headline-md text-ink">Register a new app</h2>
          <p className="text-body-sm text-ink-2">Configure a host container or federated mini app remote.</p>
        </div>
        {created ? (
          <Alert tone="success" testId="register-success">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              App registered — ready to publish your first release. Opening {created.name}…
            </span>
          </Alert>
        ) : (
          <form className="flex flex-col gap-6" onSubmit={submit}>
            {error ? <Alert>{error}</Alert> : null}
            <Field label="App name">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="CheckoutMini" />
              <span className="mt-1 block text-body-sm text-ink-2">Must be unique within your organization</span>
            </Field>
            <Field label="App type">
              <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as CreateAppInput['kind'] })} aria-label="App type">
                <option value="mini">Mini app remote</option>
                <option value="host">Host container</option>
              </Select>
              <span className="mt-1 block text-body-sm text-ink-2">Whether this app acts as the host or a federated remote</span>
            </Field>
            <Field label="Bundle ID (optional)">
              <Input value={form.bundle_id ?? ''} onChange={(e) => setForm({ ...form, bundle_id: e.target.value })} placeholder="com.flota.checkout" />
            </Field>
            <Field label="Min host version (optional)">
              <Input value={form.min_host_version ?? ''} onChange={(e) => setForm({ ...form, min_host_version: e.target.value })} placeholder="0.0.0" />
            </Field>
            <div className="flex items-center justify-end gap-2 border-t border-edge pt-4">
              <Button variant="secondary" onClick={() => navigate(`/${org}/apps`)}>Cancel</Button>
              <Button type="submit" disabled={create.isPending}>{create.isPending ? 'Registering…' : 'Register app'}</Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
