import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LandingPage } from './landing';

vi.mock('../api/services/auth', () => ({ authService: { logout: vi.fn() } }));
vi.mock('../api/services/orgs', () => ({ orgService: { list: vi.fn() } }));
vi.mock('../api/services/apps', () => ({ appService: { list: vi.fn() } }));
vi.mock('../api/services/releases', () => ({ releaseService: { list: vi.fn() } }));

function renderLanding() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']}>
        <LandingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('LandingPage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders the hero with product name, one-liner and CTAs to login/register', () => {
    renderLanding();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ship React Native updates');
    expect(screen.getAllByRole('link', { name: 'Log in' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /Register|Create an account/ }).length).toBeGreaterThan(0);
    // Feature highlights cover the promised surfaces, grounded in the shipped product.
    ['Channels & staged rollouts', 'Analytics', 'TypeScript SDK & CLI'].forEach((t) =>
      expect(screen.getByText(t)).toBeInTheDocument(),
    );
  });

  it('shows the quickstart command with a copy-to-clipboard control', async () => {
    const user = userEvent.setup();
    renderLanding();
    expect(screen.getByText('docker compose up -d')).toBeInTheDocument();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Copy quickstart command' }));
    expect(writeText).toHaveBeenCalledWith('docker compose up -d');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied to clipboard' })).toBeInTheDocument());
  });

  it('links to the documentation site', () => {
    renderLanding();
    expect(screen.getByRole('link', { name: 'Documentation' })).toHaveAttribute('href', '/docs');
  });
});
