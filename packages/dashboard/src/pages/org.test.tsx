/** TokensPage (OD-5 D4): dialog-based creation with the create-once reveal, and the token table. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateOrgModal, TokensPage } from './org';
import { orgService } from '../api/services/orgs';
import type { APIToken } from '../api/types';

vi.mock('../api/services/orgs', () => ({
  orgService: { listTokens: vi.fn(), createToken: vi.fn(), revokeToken: vi.fn(), create: vi.fn() },
}));
vi.mock('../api/services/auth', () => ({
  authService: { me: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function tokenFixture(overrides: Partial<APIToken> = {}): APIToken {
  return {
    id: 'tok-1',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    user_id: 'u1',
    org_id: 'o1',
    name: 'ci-deploy',
    prefix: 'flota_abcd',
    scopes: [],
    last_used_at: '2026-12-02T00:00:00Z',
    revoked_at: null,
    ...overrides,
  };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/acme/tokens']}>
        <Routes>
          <Route path="/:org/tokens" element={<TokensPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TokensPage', () => {
  it('lists tokens in a table behind a create trigger', async () => {
    vi.mocked(orgService.listTokens).mockResolvedValue([tokenFixture()]);
    renderPage();

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByText('ci-deploy')).toBeInTheDocument();
    expect(screen.getByTestId('create-token-trigger')).toBeInTheDocument();
  });

  it('opens the create dialog, closes it, and leaves no dialog behind', async () => {
    const user = userEvent.setup();
    vi.mocked(orgService.listTokens).mockResolvedValue([]);
    renderPage();

    await user.click(await screen.findByTestId('create-token-trigger'));
    const dialog = screen.getByRole('dialog', { name: 'Create API token' });
    expect(within(dialog).getByLabelText('Token name')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('creates a token and shows the plaintext reveal inside the dialog', async () => {
    const user = userEvent.setup();
    const created = { ...tokenFixture({ id: 'tok-2', name: 'ci' }), token: 'flota_secret_value_123' } as APIToken & { token: string };
    vi.mocked(orgService.listTokens)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([created]);
    vi.mocked(orgService.createToken).mockResolvedValue(created);
    renderPage();

    await user.click(await screen.findByTestId('create-token-trigger'));
    const dialog = screen.getByRole('dialog', { name: 'Create API token' });
    await user.type(within(dialog).getByLabelText('Token name'), 'ci');
    await user.click(within(dialog).getByRole('button', { name: 'Create token' }));

    const reveal = await within(dialog).findByTestId('token-plaintext');
    expect(reveal).toHaveTextContent('flota_secret_value_123');
    await waitFor(() => {
      expect(orgService.createToken).toHaveBeenCalledWith('acme', 'ci');
    });
  });

  it('revokes an active token from the table', async () => {
    const user = userEvent.setup();
    vi.mocked(orgService.listTokens).mockResolvedValue([tokenFixture()]);
    vi.mocked(orgService.revokeToken).mockResolvedValue(undefined);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(orgService.revokeToken).toHaveBeenCalledWith('acme', 'tok-1');
    });
  });
});

describe('CreateOrgModal (OD-5 D6 copy pin)', () => {
  it('suggests a FLOTA-specific slug placeholder', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <CreateOrgModal onClose={() => {}} onCreated={() => {}} />
      </QueryClientProvider>,
    );
    expect(screen.getByPlaceholderText('flota-demo')).toBeInTheDocument();
  });
});
