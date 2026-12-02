import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { orgService } from '../api/services/orgs';
import { appService } from '../api/services/apps';
import { authService } from '../api/services/auth';
import { useAuthStore } from '../stores/auth';
import { canPerform } from '../lib/roles';
import { formatRelative } from '../lib/format';
import { Alert, Button, Card, EmptyState, Field, Input, Modal, Spinner } from '../components/ui';
import { toApiError } from '../api/client';

// Dashboard home: cross-app snapshot with the next action named in the empty
// state (create an org → register an app).
export function DashboardHome() {
  const orgsResult = useQuery({ queryKey: ['orgs'], queryFn: orgService.list });
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  if (orgsResult.isPending) return <Spinner />;
  const list = orgsResult.data ?? [];
  if (list.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold text-slate-900">Welcome to FLOTA</h1>
        <EmptyState
          title="No organizations yet"
          hint="An organization is the tenant that holds your apps, releases, and members. Create one first, then register a host or mini app inside it."
          action={<Button onClick={() => setCreating(true)}>Create an organization</Button>}
        />
        {creating ? <CreateOrgModal onClose={() => setCreating(false)} onCreated={(slug) => navigate(`/${slug}/overview`)} /> : null}
      </div>
    );
  }
  return <OrgSummaries orgs={list.map((o) => o.slug)} />;
}

function OrgSummaries({ orgs }: { orgs: string[] }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const first = orgs[0];
  const appsResult = useQuery({ queryKey: ['apps', first], queryFn: () => appService.list(first!), enabled: first != null });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">Dashboard</h1>
        <Button onClick={() => setCreating(true)}>New organization</Button>
      </div>
      {appsResult.isPending ? (
        <Spinner />
      ) : (appsResult.data ?? []).length === 0 ? (
        <EmptyState
          title="No apps registered"
          hint="Register a host or mini app in your organization, then upload its first release."
          action={<Button onClick={() => navigate(`/${first}/overview`)}>Go to your organization</Button>}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(appsResult.data ?? []).map((app) => (
            <Card key={app.id}>
              <p className="font-medium text-slate-900">{app.name}</p>
              <p className="text-xs text-slate-500">{app.kind} · {app.slug}</p>
            </Card>
          ))}
        </div>
      )}
      {creating ? <CreateOrgModal onClose={() => setCreating(false)} onCreated={(slug) => navigate(`/${slug}/overview`)} /> : null}
    </div>
  );
}

export function CreateOrgModal({ onClose, onCreated }: { onClose: () => void; onCreated: (slug: string) => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const membershipsRefresh = useAuthStore((s) => s.setSession);

  const create = useMutation({
    mutationFn: () => orgService.create({ name, slug: slug || undefined }),
    onSuccess: async (org) => {
      queryClient.invalidateQueries({ queryKey: ['orgs'] });
      // Refresh memberships so the switcher sees the new org immediately.
      try {
        const me = await authService.me();
        membershipsRefresh(me.user, me.orgs);
      } catch {
        // switcher refresh is best-effort; the org was created
      }
      onCreated(org.slug);
    },
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <Modal title="Create organization" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError('Name is required.');
            return;
          }
          create.mutate();
        }}
      >
        {error ? <Alert>{error}</Alert> : null}
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Slug (optional — derived from the name)">
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="acme" />
        </Field>
        <Button type="submit" className="w-full" disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</Button>
      </form>
    </Modal>
  );
}


// Org overview: apps summary, member count, pending invitations.
export function OrgOverview() {
  const org = useParamsSlug();
  const orgResult = useQuery({ queryKey: ['org', org], queryFn: () => orgService.get(org) });
  const appsResult = useQuery({ queryKey: ['apps', org], queryFn: () => appService.list(org) });
  const invitationsResult = useQuery({ queryKey: ['invitations', org], queryFn: () => orgService.listInvitations(org) });
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);

  if (orgResult.isPending || appsResult.isPending) return <Spinner />;
  if (orgResult.isError) return <Alert>{toApiError(orgResult.error).message}</Alert>;

  const apps = appsResult.data ?? [];
  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">{orgResult.data.org.name}</h1>
        {role && canPerform(role, 'apps.manage') ? (
          <Link to={`/${org}/members`} className="text-sm text-indigo-600 hover:underline">Manage members</Link>
        ) : null}
      </header>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><p className="text-2xl font-semibold">{orgResult.data.member_count}</p><p className="text-sm text-slate-500">Members</p></Card>
        <Card><p className="text-2xl font-semibold">{apps.length}</p><p className="text-sm text-slate-500">Apps</p></Card>
        <Card><p className="text-2xl font-semibold">{(invitationsResult.data ?? []).length}</p><p className="text-sm text-slate-500">Pending invitations</p></Card>
      </div>
      {apps.length === 0 ? (
        <EmptyState title="No apps yet" hint="Ask an admin to register a host or mini app — releases and analytics live under apps." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {apps.map((app) => (
            <Link key={app.id} to={`/${org}/apps/${app.slug}`} className="block">
              <Card className="hover:border-indigo-400">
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
    </div>
  );
}

// The org slug every org-scoped page needs.
export function useParamsSlug(): string {
  const params = useParams();
  return params['org'] ?? '';
}

// Members page: inline role editing, invitations list, role-gated actions.
export function MembersPage() {
  const org = useParamsSlug();
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canManage = role != null && canPerform(role, 'members.manage');
  const [error, setError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);

  const members = useQuery({ queryKey: ['members', org], queryFn: () => orgService.listMembers(org) });
  const invitations = useQuery({
    queryKey: ['invitations', org],
    queryFn: () => orgService.listInvitations(org),
    enabled: canManage,
  });

  const remove = useMutation({
    mutationFn: (userID: string) => orgService.removeMember(org, userID),
    onSuccess: () => members.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });
  const setRole = useMutation({
    mutationFn: ({ userID, next }: { userID: string; next: 'owner' | 'admin' | 'member' }) => orgService.setMemberRole(org, userID, next),
    onSuccess: () => members.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });

  if (members.isPending) return <Spinner />;
  if (members.isError) return <Alert>{toApiError(members.error).message}</Alert>;

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">Members</h1>
        {canManage ? <Button onClick={() => setInviteOpen(true)}>Invite by email</Button> : null}
      </header>
      {error ? <Alert>{error}</Alert> : null}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th className="px-4 py-2">Email</th><th className="px-4 py-2">Name</th><th className="px-4 py-2">Role</th><th className="px-4 py-2" /></tr>
          </thead>
          <tbody>
            {members.data.map((m) => (
              <tr key={m.user_id} className="border-t border-slate-100">
                <td className="px-4 py-2">{m.email}</td>
                <td className="px-4 py-2">{m.name}</td>
                <td className="px-4 py-2">
                  {canManage ? (
                    <select
                      aria-label={`Role for ${m.email}`}
                      value={m.role}
                      onChange={(e) => setRole.mutate({ userID: m.user_id, next: e.target.value as 'owner' | 'admin' | 'member' })}
                      className="rounded border border-slate-300 px-2 py-1 text-sm"
                    >
                      <option value="owner">owner</option>
                      <option value="admin">admin</option>
                      <option value="member">member</option>
                    </select>
                  ) : (
                    m.role
                  )}
                </td>
                <td className="px-4 py-2 text-right">
                  {canManage && m.role !== 'owner' ? (
                    <Button variant="danger" onClick={() => remove.mutate(m.user_id)}>Remove</Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && invitations.isSuccess ? <InvitationList invitations={invitations.data} /> : null}
      {inviteOpen && canManage ? <InviteModal org={org} onClose={() => setInviteOpen(false)} /> : null}
    </div>
  );
}

function InvitationList({ invitations }: { invitations: { id: string; email: string; role: string; expires_at: string }[] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-medium text-slate-900">Pending invitations</h2>
      {invitations.length === 0 ? (
        <p className="text-sm text-slate-500">No pending invitations.</p>
      ) : (
        <ul className="divide-y rounded-lg border border-slate-200 bg-white">
          {invitations.map((inv) => (
            <li key={inv.id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>{inv.email}</span>
              <span className="text-slate-500">{inv.role} · expires {formatRelative(inv.expires_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function InviteModal({ org, onClose }: { org: string; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'owner' | 'admin' | 'member'>('member');
  const [error, setError] = useState<string | null>(null);
  const [invited, setInvited] = useState(false);
  const queryClient = useQueryClient();

  const invite = useMutation({
    mutationFn: () => orgService.invite(org, { email, role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invitations', org] });
      setInvited(true);
    },
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <Modal title="Invite to organization" onClose={onClose}>
      {invited ? (
        <Alert tone="success">Invitation sent — the accept link is in the server log (dev transport).</Alert>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            invite.mutate();
          }}
        >
          {error ? <Alert>{error}</Alert> : null}
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Role">
            <select value={role} onChange={(e) => setRole(e.target.value as 'owner' | 'admin' | 'member')} className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm">
              <option value="member">member</option>
              <option value="admin">admin</option>
              <option value="owner">owner</option>
            </select>
          </Field>
          <Button type="submit" className="w-full" disabled={invite.isPending}>{invite.isPending ? 'Inviting…' : 'Send invitation'}</Button>
        </form>
      )}
    </Modal>
  );
}

// API tokens: create-once display with revoke.
export function TokensPage() {
  const org = useParamsSlug();
  const role = useAuthStore((s) => s.memberships.find((m) => m.org.slug === org)?.role);
  const canMint = role != null && canPerform(role, 'tokens.mint');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [plaintext, setPlaintext] = useState<string | null>(null);

  const tokens = useQuery({ queryKey: ['tokens', org], queryFn: () => orgService.listTokens(org), enabled: canMint });

  const create = useMutation({
    mutationFn: () => orgService.createToken(org, name),
    onSuccess: (created) => {
      setPlaintext(created.token);
      setName('');
      tokens.refetch();
    },
    onError: (err) => setError(toApiError(err).message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => orgService.revokeToken(org, id),
    onSuccess: () => tokens.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });

  if (!canMint) {
    return <EmptyState title="Token management is owner/admin only" hint="Ask an owner or admin if you need an API token for automation." />;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold text-slate-900">API tokens</h1>
      {error ? <Alert>{error}</Alert> : null}
      {plaintext ? (
        <Alert tone="success">
          New token — copy it now, it is shown exactly once: <code className="break-all font-mono text-xs">{plaintext}</code>
        </Alert>
      ) : null}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Token name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ci-deploy" />
        </Field>
        <Button type="submit" disabled={!name.trim() || create.isPending}>Create token</Button>
      </form>
      {tokens.isPending ? (
        <Spinner />
      ) : (tokens.data ?? []).length === 0 ? (
        <EmptyState title="No API tokens" hint="Create a token for CLI or device-server automation." />
      ) : (
        <ul className="divide-y rounded-lg border border-slate-200 bg-white text-sm">
          {(tokens.data ?? []).map((t) => (
            <li key={t.id} className="flex items-center justify-between px-4 py-2">
              <div>
                <p className="font-medium">{t.name}</p>
                <p className="text-xs text-slate-500">
                  prefix {t.prefix} · {t.revoked_at ? 'revoked' : `last used ${formatRelative(t.last_used_at)}`}
                </p>
              </div>
              {!t.revoked_at ? <Button variant="danger" onClick={() => revoke.mutate(t.id)}>Revoke</Button> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
