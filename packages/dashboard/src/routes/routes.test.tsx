import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../App';
import { orgService } from '../api/services/orgs';
import { appService } from '../api/services/apps';
import { releaseService } from '../api/services/releases';
import { useAuthStore } from '../stores/auth';
import type { OrgMembership, Organization, User } from '../api/types';

// Route-table tests render the real exported `routes` through a memory
// router: precedence (static /overview over /:org), landing placement, and
// guard redirects are asserted against the actual wiring, not a copy of it.
vi.mock('../api/services/auth', () => ({
  authService: { logout: vi.fn(), me: vi.fn() },
}));
vi.mock('../api/services/orgs', () => ({
  orgService: { list: vi.fn(), get: vi.fn(), listInvitations: vi.fn() },
}));
vi.mock('../api/services/apps', () => ({
  appService: { list: vi.fn(), get: vi.fn(), listChannels: vi.fn(), listDevices: vi.fn(), analytics: vi.fn() },
}));
vi.mock('../api/services/releases', () => ({
  releaseService: { list: vi.fn() },
}));

const org = (slug: string, name: string): Organization => ({ id: `o-${slug}`, name, slug, created_at: '', updated_at: '' });
const orgResponse = (slug: string, name: string) => ({ org: org(slug, name), member_count: 2, role: 'owner' as const });
const user: User = { id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: null };

function renderAt(path: string, memberships: OrgMembership[] = [], authUser: User | null = user) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.setState({ user: authUser, memberships, activeOrgSlug: null });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('route table', () => {
  beforeEach(() => {
    vi.mocked(orgService.list).mockResolvedValue([]);
    vi.mocked(orgService.get).mockResolvedValue(orgResponse('acme', 'Acme'));
    vi.mocked(orgService.listInvitations).mockResolvedValue([]);
    vi.mocked(appService.list).mockResolvedValue([]);
    vi.mocked(appService.listChannels).mockResolvedValue([]);
    vi.mocked(appService.listDevices).mockResolvedValue({ devices: [], total: 0, limit: 50, offset: 0 });
    vi.mocked(appService.analytics).mockResolvedValue([]);
    vi.mocked(releaseService.list).mockResolvedValue([]);
  });

  it('serves the public landing at / (no shell, no auth)', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ship React Native Micro-Apps');
    expect(screen.getAllByRole('link', { name: 'Get Started' })[0]).toHaveAttribute('href', '/register');
    expect(screen.queryByTestId('sidebar')).not.toBeInTheDocument();
  });

  it('lands authenticated users on the dashboard at /overview (static route wins over /:org)', async () => {
    // An org literally named "overview" must not capture the index route:
    // the shell renders the dashboard home, not the org's overview page.
    const overviewOrg = org('overview', 'Overview Org');
    vi.mocked(orgService.list).mockResolvedValue([overviewOrg]);
    renderAt('/overview', [{ org: overviewOrg, role: 'member' }]);
    expect(await screen.findByTestId('sidebar')).toBeInTheDocument();
    // DashboardHome's empty state, not OrgOverview's.
    expect(await screen.findByText('No apps registered')).toBeInTheDocument();
  });

  it('renders the org overview with the onboarding checklist at /:org/overview (zero apps)', async () => {
    const acme = org('acme', 'Acme');
    vi.mocked(orgService.list).mockResolvedValue([acme]);
    renderAt('/acme/overview', [{ org: acme, role: 'member' }]);
    // Get-started design: action card headline + checklist tiles, with the
    // CTA linking to the dedicated Register App page.
    expect(await screen.findByRole('heading', { name: 'No apps registered' })).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-step-create-app')).toHaveAttribute('data-done', 'false');
    expect(screen.getByRole('link', { name: 'Register app' })).toHaveAttribute('href', '/acme/apps/new');
  });

  it('renders the register-app page at /:org/apps/new (static segment wins over :app)', async () => {
    const acme = org('acme', 'Acme');
    vi.mocked(orgService.list).mockResolvedValue([acme]);
    renderAt('/acme/apps/new', [{ org: acme, role: 'member' }]);
    expect(await screen.findByRole('heading', { name: 'Register a new app' })).toBeInTheDocument();
  });

  it('keeps the public landing at / for authenticated users too', () => {
    const acme = org('acme', 'Acme');
    vi.mocked(orgService.list).mockResolvedValue([acme]);
    renderAt('/', [{ org: acme, role: 'member' }]);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ship React Native Micro-Apps');
    expect(screen.queryByTestId('sidebar')).not.toBeInTheDocument();
  });

  it('sends unauthenticated visitors from /overview to login', () => {
    renderAt('/overview', [], null);
    expect(screen.getByRole('heading', { name: /log in/i })).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar')).not.toBeInTheDocument();
  });

  it('hides the onboarding checklist once the org has apps', async () => {
    const acme = org('acme', 'Acme');
    vi.mocked(orgService.list).mockResolvedValue([acme]);
    vi.mocked(appService.list).mockResolvedValue([
      { id: 'a1', created_at: '', updated_at: '', org_id: 'o1', name: 'Checkout', slug: 'checkout', kind: 'host', bundle_id: '', min_host_version: '1.0.0', size_budget_bytes: null },
    ]);
    renderAt('/acme/overview', [{ org: acme, role: 'member' }]);
    expect(await screen.findByText('Checkout')).toBeInTheDocument();
    expect(screen.queryByText('Get started')).not.toBeInTheDocument();
  });

  it('navigates every org/app tab URL through the real route table', async () => {
    const acme = org('acme', 'Acme');
    vi.mocked(orgService.list).mockResolvedValue([acme]);
    vi.mocked(appService.get).mockResolvedValue({
      id: 'a1', created_at: '', updated_at: '', org_id: 'o1', name: 'Checkout', slug: 'checkout', kind: 'host',
      bundle_id: 'com.acme.checkout', min_host_version: '1.0.0', size_budget_bytes: null,
    });
    // The devices-tab 404 (F1) was invisible to tests that rendered tab
    // panels directly — each of these walks the actual exported routes.
    const tabs: [string, () => Promise<unknown>][] = [
      ['/acme/apps/checkout', () => screen.findByText('No releases yet')],
      ['/acme/apps/checkout/analytics', () => screen.findByText(/reported yet/i)],
      ['/acme/apps/checkout/devices', () => screen.findByText('No devices seen yet')],
      ['/acme/apps/checkout/settings', () => screen.findByRole('heading', { name: 'Channels' })],
    ];
    for (const [path, assertPanel] of tabs) {
      const { unmount } = renderAt(path, [{ org: acme, role: 'member' }]);
      expect(await assertPanel()).toBeInTheDocument();
      unmount();
    }
  });

  it('renders the branded not-found page for unknown URLs, with no redirect', () => {
    const acme = org('acme', 'Acme');
    vi.mocked(orgService.list).mockResolvedValue([acme]);
    // Constructed URL from Replay mx7c9gdu: 'settings' is a reserved top
    // slug, so it must render not-found in place — never the org app page
    // for a bogus slug, and never a redirect.
    renderAt('/settings/apps', [{ org: acme, role: 'member' }]);
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByText('No releases yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Checkout' })).not.toBeInTheDocument();
  });
});
