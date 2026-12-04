import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authService } from '../api/services/auth';
import { sessionService } from '../api/services/sessions';
import { Alert, Button, Card, Field, Input, PageHeader, Pill, SettingsRow, Spinner } from '../components/ui';
import { toApiError } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { formatDateTime } from '../lib/format';
import type { SessionInfo } from '../api/types';

// Active sessions (D6): settings rows with client metadata, revoke one at a
// time. Revoking the current session signs that browser out on its next
// request.
function SessionsCard() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => sessionService.list() });

  const revoke = useMutation({
    mutationFn: (id: string) => sessionService.revoke(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sessions'] }),
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <Card>
      <h3 className="text-base font-semibold text-ink">Sessions</h3>
      <p className="mt-1 text-body-sm text-ink-2">Browsers currently signed in to your account. Revoking one signs it out.</p>
      {/* Reserved while pending: without it the late list render shifted
          everything below (Replay mx7cdoca). */}
      <div className="mt-2 min-h-20">
        {error ? <Alert>{error}</Alert> : null}
        {sessions.isPending ? <Spinner /> : null}
        {sessions.isError ? <Alert>{toApiError(sessions.error).message}</Alert> : null}
        {sessions.data ? (
          sessions.data.sessions.length === 0 ? (
            <p className="py-2 text-sm text-ink-3">No active sessions.</p>
          ) : (
            <div data-testid="session-list">
              {sessions.data.sessions.map((s: SessionInfo) => (
                <SettingsRow
                  key={s.id}
                  title={s.user_agent || 'Unknown client'}
                  description={`${s.ip || 'unknown ip'} · last used ${formatDateTime(s.updated_at)}${s.current ? ' · this session' : ''}${s.revoked_at ? ' · revoked' : ''}`}
                >
                  <span title={s.user_agent} data-testid="session-row">
                    {s.revoked_at ? null : (
                      <Button variant="secondary" onClick={() => revoke.mutate(s.id)} disabled={revoke.isPending}>
                        Revoke
                      </Button>
                    )}
                  </span>
                </SettingsRow>
              ))}
            </div>
          )
        ) : null}
      </div>
    </Card>
  );
}

// Account settings (settings design): sections as cards, rows as
// title/description + control (SettingsRow). Change password revokes every
// session server-side, so the user signs in again.
export function AccountSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [resendState, setResendState] = useState<'idle' | 'sent'>('idle');

  const change = useMutation({
    mutationFn: () => authService.changePassword({ current_password: current, new_password: next }),
    onSuccess: () => setChanged(true),
    onError: (err) => setError(toApiError(err).message),
  });
  const resend = useMutation({
    mutationFn: () => authService.resendVerification(user?.email ?? ''),
    onSuccess: () => setResendState('sent'),
  });

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Settings" subtitle="Your account, sessions, and credentials." />
      <SessionsCard />
      <Card>
        <h3 className="text-base font-semibold text-ink">Profile</h3>
        <div className="mt-2">
          <SettingsRow title={user?.name ?? ''} description={user?.email}>
            {user?.email_verified_at == null ? (
              resendState === 'sent' ? (
                <Alert tone="success">Verification email sent (server log in development).</Alert>
              ) : (
                <Button variant="secondary" onClick={() => resend.mutate()} disabled={resend.isPending}>Resend verification email</Button>
              )
            ) : (
              <Pill tone="positive">Email verified</Pill>
            )}
          </SettingsRow>
        </div>
      </Card>
      <Card>
        <h3 className="text-base font-semibold text-ink">Change password</h3>
        {changed ? (
          <Alert tone="success">Password changed. All sessions were revoked — log in again with the new password.</Alert>
        ) : (
          <form
            className="mt-2 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              if (next.length < 8) {
                setError('New password must be at least 8 characters.');
                return;
              }
              change.mutate();
            }}
          >
            {error ? <Alert>{error}</Alert> : null}
            <Field label="Current password">
              <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
            <Field label="New password">
              <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            </Field>
            <Button type="submit" disabled={change.isPending}>{change.isPending ? 'Changing…' : 'Change password'}</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
