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

  it('renders the hero with the design headline and Sign In / Get Started nav', () => {
    renderLanding();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ship React Native Micro-Apps');
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/login');
    expect(screen.getAllByRole('link', { name: 'Get Started' })[0]).toHaveAttribute('href', '/register');
    expect(screen.getByRole('link', { name: 'Console' })).toHaveAttribute('href', '/overview');
    expect(screen.getAllByRole('link', { name: 'Read Documentation' })[0]).toHaveAttribute('href', '/docs');
  });

  it('ships grounded copy only — the design’s invented stats never render', () => {
    renderLanding();
    expect(screen.queryByText(/42,500/)).not.toBeInTheDocument();
    expect(screen.queryByText(/99\.98/)).not.toBeInTheDocument();
    expect(screen.queryByText(/120\s*ms/)).not.toBeInTheDocument();
    expect(screen.queryByText(/v4\.2\.0/)).not.toBeInTheDocument();
  });

  it('keeps the grounded feature copy and three-step onboarding', () => {
    renderLanding();
    // Feature highlights cover the promised surfaces, grounded in the shipped product.
    ['Channels & staged rollouts', 'Analytics', 'TypeScript SDK & CLI'].forEach((t) =>
      expect(screen.getByText(t)).toBeInTheDocument(),
    );
    expect(screen.getByText('Three Steps to Production')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Built for Mobile Platform Teams' })).toBeInTheDocument();
    // Section anchors from the site nav resolve to real targets.
    expect(screen.getByRole('link', { name: 'Onboarding' })).toHaveAttribute('href', '#onboarding');
    expect(screen.getByRole('link', { name: 'Capabilities' })).toHaveAttribute('href', '#capabilities');
  });

  it('shows the grounded flota publish transcript and merges the quickstart card', async () => {
    const user = userEvent.setup();
    renderLanding();
    // Commands and flags per docs/reference/cli.mdx; output lines match the CLI's own strings.
    expect(screen.getByText(/flota releases upload checkout-mini/)).toBeInTheDocument();
    expect(screen.getByText(/flota channels rollout checkout-mini production --percent 35 --yes/)).toBeInTheDocument();
    expect(screen.getByText(/published 1.4.2 to channel production/)).toBeInTheDocument();
    // The former docker compose quickstart card is folded into the CLI card.
    expect(screen.getByText(/docker compose up -d/)).toBeInTheDocument();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Copy publish commands' }));
    expect(writeText).toHaveBeenCalledWith(
      'flota releases upload checkout-mini --channel production --files dist/index.hbc\nflota channels rollout checkout-mini production --percent 35 --yes',
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Commands copied to clipboard' })).toBeInTheDocument());
  });

  it('anchors the Documentation links as native /docs navigations, not router links', () => {
    renderLanding();
    // The docs are a separate Docusaurus bundle served under /docs by the Go
    // server — the dashboard router has no /docs route, so these links must be
    // full-page native anchors, never intercepted by the client router.
    const navDocs = screen.getByRole('link', { name: 'Documentation' });
    expect(navDocs).toHaveAttribute('href', '/docs');
    expect(navDocs.tagName).toBe('A');
    const heroDocs = screen.getAllByRole('link', { name: 'Read Documentation' });
    expect(heroDocs.length).toBeGreaterThanOrEqual(2); // hero button + closing CTA
    heroDocs.forEach((el) => {
      expect(el).toHaveAttribute('href', '/docs');
      expect(el.tagName).toBe('A');
    });
    const footerDocs = screen.getByRole('link', { name: 'Docs' });
    expect(footerDocs).toHaveAttribute('href', '/docs');
    expect(footerDocs.tagName).toBe('A');
    // True route links stay on the router <Link>.
    expect(screen.getByRole('link', { name: 'Console' })).toHaveAttribute('href', '/overview');
  });

  it('grounds the resolve, SDK, and environments sections in shipped behavior', () => {
    renderLanding();
    expect(screen.getByRole('heading', { level: 2, name: 'How a Device Resolves a Bundle' })).toBeInTheDocument();
    expect(screen.getByText(/GET \/device\/v1\/resolve/)).toBeInTheDocument();
    ['App', 'Channel', 'Platform', 'Runtime', 'Host version', 'Rollout cohort'].forEach((term) =>
      expect(screen.getByText(term)).toBeInTheDocument(),
    );
    expect(screen.getByText('SHA-256 integrity, verified before load')).toBeInTheDocument();
    expect(screen.getByText('Last-good fallback, offline-friendly')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Wire a Host in a Few Lines' })).toBeInTheDocument();
    // Snippet options match packages/ts-sdk/src (flota.ts, repack.ts).
    expect(screen.getByText(/createFlota\(/)).toBeInTheDocument();
    expect(screen.getByText(/resolveParams: \{ deviceId: getDeviceId\(\), platform: Platform\.OS \}/)).toBeInTheDocument();
    expect(screen.getByText(/ScriptManager\.shared\.addResolver\(resolver\)/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Environments, Promote, Rollback' })).toBeInTheDocument();
    ['Environments hold channels', 'Staged percentage rollouts', 'Promote up the ladder', 'Instant rollback'].forEach((t) =>
      expect(screen.getByText(t)).toBeInTheDocument(),
    );
    // Closing CTA: router link to /register, native anchor to /docs.
    expect(screen.getAllByRole('link', { name: 'Launch Control Plane' }).length).toBeGreaterThanOrEqual(2);
  });

  it('links to the documentation site', () => {
    renderLanding();
    expect(screen.getAllByRole('link', { name: 'Docs' })[0]).toHaveAttribute('href', '/docs');
  });
});
