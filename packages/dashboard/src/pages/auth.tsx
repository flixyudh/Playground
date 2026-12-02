import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { authService } from '../api/services/auth';
import { orgService } from '../api/services/orgs';
import { useAuthStore } from '../stores/auth';
import { Alert, Button, Field, Input } from '../components/ui';
import { toApiError } from '../api/client';

// Anonymous shell shared by every auth screen.
export function AuthShell({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="mb-6 text-center text-2xl font-semibold text-slate-900">
          <span className="text-indigo-600">FLOTA</span> · {title}
        </h1>
        {children}
        {footer ? <div className="mt-4 text-center text-sm text-slate-500">{footer}</div> : null}
      </div>
    </div>
  );
}

function useNextParam(): string {
  const [params] = useSearchParams();
  const next = params.get('next') ?? '/';
  return next.startsWith('/') ? next : '/';
}

export function LoginPage() {
  const navigate = useNavigate();
  const next = useNextParam();
  const queryClient = useQueryClient();
  const setSession = useAuthStore((s) => s.setSession);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: authService.login,
    onSuccess: async () => {
      const me = await authService.me();
      setSession(me.user, me.orgs);
      queryClient.setQueryData(['me'], me);
      navigate(next, { replace: true });
    },
    onError: (err) => setError(toApiError(err).message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email || !password) {
      setError('Enter your email and password.');
      return;
    }
    login.mutate({ email, password });
  };

  return (
    <AuthShell
      title="Log in"
      footer={<span>No account? <Link className="text-indigo-600 hover:underline" to="/register">Register</Link></span>}
    >
      <form className="space-y-4" onSubmit={submit} noValidate>
        {error ? <Alert>{error}</Alert> : null}
        <Field label="Email">
          <Input type="email" name="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <Input type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" disabled={login.isPending}>
          {login.isPending ? 'Logging in…' : 'Log in'}
        </Button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link className="text-indigo-600 hover:underline" to="/forgot-password">Forgot password?</Link>
        <Link className="text-indigo-600 hover:underline" to="/verify-email">Verify email</Link>
      </div>
    </AuthShell>
  );
}

export function RegisterPage() {
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'name' | 'email' | 'password', string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [registered, setRegistered] = useState(false);

  const register = useMutation({
    mutationFn: authService.register,
    onSuccess: () => setRegistered(true),
    onError: (err) => setError(toApiError(err).message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const errors: typeof fieldErrors = {};
    if (!form.name.trim()) errors['name'] = 'Name is required.';
    if (!/^\S+@\S+\.\S+$/.test(form.email)) errors['email'] = 'Enter a valid email address.';
    if (form.password.length < 8) errors['password'] = 'Password must be at least 8 characters.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    register.mutate(form);
  };

  if (registered) {
    return (
      <AuthShell title="Check your email">
        <Alert tone="success">Verification link sent to {form.email}. The link appears in the server log in development.</Alert>
        <div className="mt-4 text-center text-sm">
          <Link className="text-indigo-600 hover:underline" to="/verify-email">I have a verification token</Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Register" footer={<span>Have an account? <Link className="text-indigo-600 hover:underline" to="/login">Log in</Link></span>}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        {error ? <Alert>{error}</Alert> : null}
        <Field label="Name" error={fieldErrors['name']}>
          <Input name="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Email" error={fieldErrors['email']}>
          <Input type="email" name="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Password" error={fieldErrors['password']}>
          <Input type="password" name="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? 'Registering…' : 'Create account'}
        </Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);

  const send = useMutation({ mutationFn: authService.forgotPassword, onSuccess: () => setSent(true) });

  return (
    <AuthShell title="Forgot password" footer={<Link className="text-indigo-600 hover:underline" to="/login">Back to login</Link>}>
      {sent ? (
        <Alert tone="success">If that address is registered, a single-use reset link was sent (server log in development).</Alert>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate(email);
          }}
        >
          <Field label="Email">
            <Input type="email" name="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={send.isPending}>{send.isPending ? 'Sending…' : 'Send reset link'}</Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const navigate = useNavigate();

  const reset = useMutation({
    mutationFn: () => authService.resetPassword(token, password),
    onSuccess: () => setDone(true),
    onError: (err) => setError(toApiError(err).message),
  });

  if (done) {
    return (
      <AuthShell title="Password reset">
        <Alert tone="success">Password updated and all sessions revoked. Log in with the new password.</Alert>
        <Button className="mt-4 w-full" onClick={() => navigate('/login')}>Go to login</Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Reset password">
      {error ? <div className="mb-4"><Alert>{error}</Alert></div> : null}
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (password.length < 8) {
            setError('Password must be at least 8 characters.');
            return;
          }
          reset.mutate();
        }}
      >
        <Field label="New password">
          <Input type="password" name="new_password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" disabled={!token || reset.isPending}>{reset.isPending ? 'Resetting…' : 'Reset password'}</Button>
      </form>
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);

  const verify = useMutation({
    mutationFn: () => authService.verifyEmail(token),
    onSuccess: () => setVerified(true),
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <AuthShell title="Verify email">
      {verified ? <Alert tone="success">Email verified — you can log in now.</Alert> : null}
      {error ? <div className="mb-4"><Alert>{error}</Alert></div> : null}
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          verify.mutate();
        }}
      >
        <Field label="Verification token (from the email link)">
          <Input name="token" value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" disabled={verify.isPending}>{verify.isPending ? 'Verifying…' : 'Verify'}</Button>
      </form>
    </AuthShell>
  );
}

export function InviteAcceptPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const location = useLocation();
  const queryClient = useQueryClient();
  const setSession = useAuthStore((s) => s.setSession);
  const user = useAuthStore((s) => s.user);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  const accept = useMutation({
    mutationFn: () => orgService.acceptInvitation(token),
    onSuccess: async () => {
      setAccepted(true);
      const me = await authService.me();
      setSession(me.user, me.orgs);
      queryClient.setQueryData(['me'], me);
    },
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <AuthShell title="Join organization">
      {accepted ? (
        <>
          <Alert tone="success">Invitation accepted — the org is now in your switcher.</Alert>
          <Button className="mt-4 w-full" onClick={() => (user ? window.location.assign('/') : window.location.assign('/login'))}>Continue</Button>
        </>
      ) : user ? (
        <>
          {error ? <div className="mb-4"><Alert>{error}</Alert></div> : null}
          <Button className="w-full" onClick={() => accept.mutate()} disabled={accept.isPending}>
            {accept.isPending ? 'Accepting…' : 'Accept invitation'}
          </Button>
        </>
      ) : (
        <>
          {error ? <div className="mb-4"><Alert>{error}</Alert></div> : null}
          <p className="text-sm text-slate-600">Log in or register first — the invitation attaches to your account.</p>
          <Button className="mt-4 w-full" onClick={() => {
            const next = encodeURIComponent(location.pathname + location.search);
            window.location.assign(`/login?next=${next}`);
          }}>
            Log in to accept
          </Button>
        </>
      )}
    </AuthShell>
  );
}
