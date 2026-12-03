import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Plus, Users, Boxes } from 'lucide-react';
import { orgService } from '../api/services/orgs';
import { appService } from '../api/services/apps';
import { authService } from '../api/services/auth';
import { useAuthStore } from '../stores/auth';
import { formatRelative } from '../lib/format';
import { Alert, Avatar, avatarTone, Button, Card, DesignTable, EmptyState, Field, Input, Modal, PageHeader, Pill, pillClasses, Spinner, StatTile, Td } from '../components/ui';
import { OnboardingChecklist } from '../components/OnboardingChecklist';
import { initialsOf } from '../components/AppShell';
import { toApiError } from '../api/client';
import type { Role } from '../api/types';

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
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle="Your organizations and their registered apps."
        action={
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New organization
          </Button>
        }
      />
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
          {(appsResult.data ?? []).map((app, i) => (
            <Card key={app.id}>
              <div className="flex items-center gap-2">
                <Avatar initials={initialsOf(app.bundle_id || app.slug)} tone={avatarTone(i)} shape="square" />
                <div className="min-w-0">
                  <p className="text-title-md text-ink">{app.name}</p>
                  <p className="text-body-sm text-ink-2">{app.kind} · {app.slug}</p>
                </div>
              </div>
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
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="flota-demo" />
        </Field>
        <Button type="submit" className="w-full" disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</Button>
      </form>
    </Modal>
  );
}


// Org overview: stat tiles, app cards, first-run onboarding. The design's
// cross-app metric tiles, org chart, and activity timeline are descoped —
// the API serves those numbers per-app only.
export function OrgOverview() {
  const org = useParamsSlug();
  const orgResult = useQuery({ queryKey: ['org', org], queryFn: () => orgService.get(org) });
  const appsResult = useQuery({ queryKey: ['apps', org], queryFn: () => appService.list(org) });
  const invitationsResult = useQuery({ queryKey: ['invitations', org], queryFn: () => orgService.listInvitations(org) });

  if (orgResult.isPending || appsResult.isPending) return <Spinner />;
  if (orgResult.isError) return <Alert>{toApiError(orgResult.error).message}</Alert>;

  const apps = appsResult.data ?? [];
  return (
    <div className="space-y-6">
      <section aria-label="Key metrics" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <StatTile label="Members" value={orgResult.data.member_count} icon={Users} note={<Link to={`/${org}/members`} className="hover:underline">Manage members</Link>} />
        <StatTile label="Apps" value={apps.length} icon={Boxes} note="Host containers and mini app remotes" />
        <StatTile
          label="Pending invitations"
          value={invitationsResult.isSuccess ? (invitationsResult.data ?? []).length : '…'}
          icon={Mail}
          iconClassName="text-ink-2"
          note="Awaiting accept or expiry"
        />
      </section>
      {apps.length === 0 ? (
        // First-run onboarding: derive every step from live query state and
        // link into the real flows.
        <OnboardingChecklist org={org} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {apps.map((app, i) => (
            <Link key={app.id} to={`/${org}/apps/${app.slug}`} className="block">
              <Card>
                <div className="flex items-center gap-3">
                  <Avatar initials={initialsOf(app.bundle_id || app.slug)} tone={avatarTone(i)} shape="square" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-title-md text-ink">{app.name}</p>
                      <Pill tone="neutral">{app.kind}</Pill>
                    </div>
                    <p className="mt-1 text-body-sm text-ink-2">{app.bundle_id || app.slug} · min host {app.min_host_version}</p>
                  </div>
                </div>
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

// Role pill tint per the members design: owner positive, admin secondary,
// member neutral. The <select> keeps the editor affordance reachable while
// presenting as the design's pill.
export function rolePillTone(role: Role) {
  if (role === 'owner') return 'positive' as const;
  if (role === 'admin') return 'secondary' as const;
  return 'neutral' as const;
}

// Members page: design table with initials avatars and tinted role pills
// (the inline role editor stays, styled as a pill), invitations list, and
// owner-remove protection. The design's Last Active / Added Date columns are
// descoped — memberships track neither.
export function MembersPage() {
  const org = useParamsSlug();
  const [error, setError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);

  const members = useQuery({ queryKey: ['members', org], queryFn: () => orgService.listMembers(org) });
  const invitations = useQuery({
    queryKey: ['invitations', org],
    queryFn: () => orgService.listInvitations(org),
  });

  const remove = useMutation({
    mutationFn: (userID: string) => orgService.removeMember(org, userID),
    onSuccess: () => members.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });
  const setRole = useMutation({
    mutationFn: ({ userID, next }: { userID: string; next: Role }) => orgService.setMemberRole(org, userID, next),
    onSuccess: () => members.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });

  if (members.isPending) return <Spinner />;
  if (members.isError) return <Alert>{toApiError(members.error).message}</Alert>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Members"
        subtitle="Manage organization access and roles."
        action={
          <Button onClick={() => setInviteOpen(true)}>
            <Mail className="h-4 w-4" aria-hidden="true" /> Invite member
          </Button>
        }
      />
      {error ? <Alert>{error}</Alert> : null}
      <DesignTable headers={['Member', 'Role', <span className="sr-only" key="actions">Actions</span>]} ariaLabel="Members">
        {members.data.map((m, i) => (
          <tr key={m.user_id} data-testid="member-row" className="transition-colors duration-state-change hover:bg-surface-2 motion-reduce:transition-none">
            <Td>
              <div className="flex items-center gap-2">
                <Avatar initials={initialsOf(m.email)} tone={avatarTone(i)} />
                <div className="flex min-w-0 flex-col">
                  <span className="text-title-md text-ink">{m.name}</span>
                  <span className="text-body-sm text-ink-2">{m.email}</span>
                </div>
              </div>
            </Td>
            <Td>
              <select
                aria-label={`Role for ${m.email}`}
                value={m.role}
                onChange={(e) => setRole.mutate({ userID: m.user_id, next: e.target.value as Role })}
                className={`cursor-pointer appearance-none rounded-full px-2.5 py-0.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${pillClasses(rolePillTone(m.role))}`}
              >
                <option value="owner">owner</option>
                <option value="admin">admin</option>
                <option value="member">member</option>
              </select>
            </Td>
            <Td className="text-right">
              {m.role !== 'owner' ? (
                <Button variant="danger-outline" onClick={() => remove.mutate(m.user_id)}>Remove</Button>
              ) : null}
            </Td>
          </tr>
        ))}
      </DesignTable>
      {invitations.isSuccess ? <InvitationList invitations={invitations.data} /> : null}
      {inviteOpen ? <InviteModal org={org} onClose={() => setInviteOpen(false)} /> : null}
    </div>
  );
}

function InvitationList({ invitations }: { invitations: { id: string; email: string; role: string; expires_at: string }[] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-title-lg text-ink">Pending invitations</h2>
      {invitations.length === 0 ? (
        <p className="text-sm text-ink-3">No pending invitations.</p>
      ) : (
        <ul className="divide-y rounded-md border border-edge bg-surface">
          {invitations.map((inv) => (
            <li key={inv.id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>{inv.email}</span>
              <span className="text-ink-3">{inv.role} · expires {formatRelative(inv.expires_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function InviteModal({ org, onClose }: { org: string; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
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
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} className="w-full rounded-sm border border-edge-strong bg-surface px-3 py-1.5 text-sm text-ink focus:border-accent focus:outline-none">
              <option value="member">member</option>
              <option value="admin">admin</option>
              <option value="owner">owner</option>
            </select>
          </Field>
          <div className="flex justify-end gap-2 border-t border-edge pt-4">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={invite.isPending}>{invite.isPending ? 'Inviting…' : 'Send invitation'}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// API tokens: create-once display with revoke. Creation is a dialog (the
// house Modal pattern — invite member, create channel) because the plaintext
// token is shown exactly once and belongs in a context the user actively
// opened; the list stays a table behind it.
export function TokensPage() {
  const org = useParamsSlug();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tokens = useQuery({ queryKey: ['tokens', org], queryFn: () => orgService.listTokens(org) });

  const create = useMutation({
    mutationFn: () => orgService.createToken(org, name),
    onSuccess: (created) => {
      setPlaintext(created.token);
      setName('');
      setDialogError(null);
      tokens.refetch();
    },
    onError: (err) => setDialogError(toApiError(err).message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => orgService.revokeToken(org, id),
    onSuccess: () => tokens.refetch(),
    onError: (err) => setError(toApiError(err).message),
  });

  const closeDialog = () => {
    setCreating(false);
    setPlaintext(null);
    setDialogError(null);
    setName('');
  };

  return (
    <div className="space-y-6">
      {error ? <Alert>{error}</Alert> : null}
      <div className="flex justify-end">
        <Button data-testid="create-token-trigger" onClick={() => setCreating(true)}>Create token</Button>
      </div>
      {tokens.isPending ? (
        <Spinner />
      ) : (tokens.data ?? []).length === 0 ? (
        <EmptyState title="No API tokens" hint="Create a token for CLI or device-server automation." />
      ) : (
        <DesignTable headers={['Name', 'Prefix', 'Usage', <span className="sr-only" key="actions">Actions</span>]} ariaLabel="API tokens">
          {(tokens.data ?? []).map((t) => (
            <tr key={t.id} data-testid="token-row" className="transition-colors duration-state-change hover:bg-surface-2 motion-reduce:transition-none">
              <Td className="font-medium">{t.name}</Td>
              <Td className="font-mono text-xs text-ink-2">{t.prefix}</Td>
              <Td className="text-ink-2">{t.revoked_at ? 'revoked' : `last used ${formatRelative(t.last_used_at)}`}</Td>
              <Td className="text-right">
                {!t.revoked_at ? <Button variant="danger" onClick={() => revoke.mutate(t.id)}>Revoke</Button> : null}
              </Td>
            </tr>
          ))}
        </DesignTable>
      )}
      {creating ? (
        <Modal title="Create API token" onClose={closeDialog}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) {
                setDialogError('Name is required.');
                return;
              }
              create.mutate();
            }}
          >
            {dialogError ? <Alert>{dialogError}</Alert> : null}
            {plaintext ? (
              <Alert tone="success" testId="token-plaintext">
                New token — copy it now, it is shown exactly once: <code className="break-all font-mono text-xs">{plaintext}</code>
              </Alert>
            ) : (
              <>
                <Field label="Token name">
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ci-deploy" />
                </Field>
                <Button type="submit" className="w-full" disabled={!name.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create token'}</Button>
              </>
            )}
          </form>
        </Modal>
      ) : null}
    </div>
  );
}

