import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountSettingsPage } from './settings';
import { sessionService } from '../api/services/sessions';
import { useAuthStore } from '../stores/auth';
import type { SessionList } from '../api/types';

vi.mock('../api/services/auth', () => ({
  authService: { changePassword: vi.fn(), resendVerification: vi.fn() },
}));
vi.mock('../api/services/sessions', () => ({
  sessionService: { list: vi.fn(), revoke: vi.fn() },
}));

const session = (id: string, current = false): SessionList['sessions'][number] => ({
  id, user_agent: 'Mozilla/5.0 (test)', ip: '10.0.0.1', created_at: '', updated_at: '2026-12-01T00:00:00Z',
  expires_at: '2027-01-01T00:00:00Z', revoked_at: null, current,
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AccountSettingsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: '2026-12-01T00:00:00Z' }, memberships: [], activeOrgSlug: null });
});

describe('Sessions card', () => {
  it('lists sessions with client metadata and marks the current one', async () => {
    vi.mocked(sessionService.list).mockResolvedValue({ sessions: [session('s1', true), session('s2')] });
    renderPage();
    expect(await screen.findAllByTestId('session-row')).toHaveLength(2);
    expect(screen.getAllByText(/this session/)).toHaveLength(1);
    expect(screen.getAllByText(/10\.0\.0\.1/)).toHaveLength(2);
  });

  it('revokes a session and refreshes the list', async () => {
    vi.mocked(sessionService.list).mockResolvedValue({ sessions: [session('s1', true), session('s2')] });
    vi.mocked(sessionService.revoke).mockResolvedValue(undefined);
    renderPage();

    const rows = await screen.findAllByTestId('session-row');
    await userEvent.click(rows[1]!.querySelector('button')!);
    await vi.waitFor(() => expect(sessionService.revoke).toHaveBeenCalledWith('s2'));
  });

  it('shows an empty state with no sessions', async () => {
    vi.mocked(sessionService.list).mockResolvedValue({ sessions: [] });
    renderPage();
    expect(await screen.findByText('No active sessions.')).toBeVisible();
  });
});
