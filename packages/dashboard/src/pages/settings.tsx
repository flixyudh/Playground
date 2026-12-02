import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authService } from '../api/services/auth';
import { sessionService } from '../api/services/sessions';
import { Alert, Button, Card, Field, Input, Spinner } from '../components/ui';
import { toApiError } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { formatDateTime } from '../lib/format';
import type { SessionInfo } from '../api/types';

// Active sessions (D6): list with client metadata, revoke one at a time.
// Revoking the current session signs that browser out on its next request.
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
      <h3 className="font-medium text-slate-900">Sessions</h3>
      <p className="mt-1 text-sm text-slate-500">Browsers currently signed in to your account. Revoking one signs it out.</p>
      {error ? <Alert>{error}</Alert> : null}
      {sessions.isPending ? <Spinner /> : null}
      {sessions.isError ? <Alert>{toApiError(sessions.error).message}</Alert> : null}
      {sessions.data ? (
        sessions.data.sessions.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No active sessions.</p>
        ) : (
          <ul className="mt-2 divide-y text-sm" data-testid="session-list">
            {sessions.data.sessions.map((s: SessionInfo) => (
              <li key={s.id} data-testid="session-row" className="flex items-center justify-between gap-3 py-1.5">
                <div className="min-w-0">
                  <p className="truncate" title={s.user_agent}>{s.user_agent || 'Unknown client'}</p>
                  <p className="text-xs text-slate-500">
                    {s.ip || 'unknown ip'} · last used {formatDateTime(s.updated_at)}
                    {s.current ? ' · this session' : ''}
                    {s.revoked_at ? ' · revoked' : ''}
                  </p>
                </div>
                {s.revoked_at ? null : (
                  <Button variant="secondary" onClick={() => revoke.mutate(s.id)} disabled={revoke.isPending}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Card>
  );
}

// Change password (revokes every session server-side, so the user signs in
// again) + email re-verification request.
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
      <h1 className="text-xl font-semibold text-slate-900">Account settings</h1>
      <SessionsCard />
      <Card>
        <h3 className="font-medium text-slate-900">Profile</h3>
        <p className="mt-1 text-sm text-slate-600">{user?.name} · {user?.email}</p>
        {user?.email_verified_at == null ? (
          resendState === 'sent' ? (
            <Alert tone="success">Verification email sent (server log in development).</Alert>
          ) : (
            <Button variant="secondary" className="mt-2" onClick={() => resend.mutate()} disabled={resend.isPending}>Resend verification email</Button>
          )
        ) : (
          <p className="mt-1 text-xs text-emerald-600">Email verified</p>
        )}
      </Card>
      <Card>
        <h3 className="font-medium text-slate-900">Change password</h3>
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
