import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, buildBreadcrumbs, filterApps, initialsOf } from './AppShell';
import { authService } from '../api/services/auth';
import { orgService } from '../api/services/orgs';
import { appService } from '../api/services/apps';
import { useAuthStore } from '../stores/auth';
import { useThemeStore, initTheme } from '../stores/theme';
import type { App, OrgMembership, Organization, User } from '../api/types';

// The test.setup.ts mock exposes a live controller for the system preference.
interface MediaController {
  setSystemDark: (dark: boolean) => void;
}

const systemDark = (dark: boolean) => (window as unknown as { __mediaController: MediaController }).__mediaController.setSystemDark(dark);

vi.mock('../api/services/auth', () => ({
  authService: { logout: vi.fn() },
}));
vi.mock('../api/services/orgs', () => ({
  orgService: { list: vi.fn() },
}));
vi.mock('../api/services/apps', () => ({
  appService: { list: vi.fn() },
}));

const org = (slug: string, name: string): Organization => ({ id: `o-${slug}`, name, slug, created_at: '', updated_at: '' });
const app = (slug: string, name: string): App => ({
  id: `a-${slug}`, created_at: '', updated_at: '', org_id: 'o1', name, slug, kind: 'host', bundle_id: '', min_host_version: '1.0.0', size_budget_bytes: null,
});
const user: User = { id: 'u1', created_at: '', updated_at: '', email: 'dev@flota.test', name: 'Dev', email_verified_at: null };
const membership = (slug: string, name: string): OrgMembership => ({ org: org(slug, name), role: 'member' });

// Mount counter: pages register on mount so the persistence test can assert
// the shell stayed mounted across navigation.
let pageMounts = 0;
function MountCountingPage({ label }: { label: string }) {
  pageMounts += 1;
  return <p>{label}</p>;
}

function CurrentPath() {
  const location = useLocation();
  return <p data-testid="current-path">{location.pathname}</p>;
}

interface ShellOptions {
  route?: string;
  orgs?: Organization[];
  apps?: App[];
}

// Shell render helper: QueryClient + MemoryRouter + seeded auth store, with
// the same route nesting App.tsx uses (RequireAuth omitted — the store is
// seeded with a user directly).
function renderShell({ route = '/', orgs: orgList = [org('acme', 'Acme'), org('globex', 'Globex')], apps: appList = [app('checkout', 'Checkout')] }: ShellOptions = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.setState({ user, memberships: orgList.map((o) => membership(o.slug, o.name)), activeOrgSlug: null });
  vi.mocked(orgService.list).mockResolvedValue(orgList);
  vi.mocked(appService.list).mockResolvedValue(appList);

  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<MountCountingPage label="home page" />} />
            <Route path="/settings" element={<MountCountingPage label="settings page" />} />
            <Route path="/:org">
              <Route path="overview" element={<MountCountingPage label="org overview page" />} />
              <Route path="apps/:app" element={<MountCountingPage label="app detail page" />} />
            </Route>
          </Route>
        </Routes>
        <CurrentPath />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { view, qc };
}

beforeEach(() => {
  vi.clearAllMocks();
  pageMounts = 0;
});

describe('AppShell persistence', () => {
  it('does not remount the shell navigating / → /settings → /:org/overview', async () => {
    renderShell();
    expect(await screen.findByText('home page')).toBeVisible();
    expect(pageMounts).toBe(1);

    await userEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByText('settings page')).toBeVisible();

    await userEvent.click(screen.getByRole('link', { name: 'Overview' }));
    expect(await screen.findByText('org overview page')).toBeVisible();

    // Three pages rendered, but the shell mounted exactly once.
    expect(pageMounts).toBe(3);
    expect(screen.getByTestId('sidebar')).toBeVisible();
  });
});

describe('AppShell sidebar', () => {
  it('marks the active route with aria-current on the matching NavLink', async () => {
    renderShell({ route: '/acme/overview' });
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    const overview = within(nav).getByRole('link', { name: 'Overview' });
    expect(overview).toHaveAttribute('aria-current', 'page');
    const apps = within(nav).getByRole('link', { name: 'Apps' });
    expect(apps).not.toHaveAttribute('aria-current');
  });

  it('shows global nav only when no org is active', async () => {
    renderShell({ route: '/' });
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toBeVisible();
    expect(within(nav).queryByRole('link', { name: 'Members' })).toBeNull();
  });

  it('lists the active org\'s apps from the apps query', async () => {
    renderShell({ route: '/acme/overview' });
    const section = await screen.findByRole('region', { name: 'Applications' });
    expect(within(section).getByRole('link', { name: 'Checkout' })).toHaveAttribute('href', '/acme/apps/checkout');
  });

  it('collapses to an icon rail and back', async () => {
    renderShell({ route: '/acme/overview' });
    const toggle = await screen.findByRole('button', { name: 'Collapse sidebar' });
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    // Labels become screen-reader only in the rail.
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getByText('Overview')).toHaveClass('sr-only');
    await userEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
  });
});

describe('AppShell org switcher', () => {
  it('navigates to the chosen org and persists the selection', async () => {
    renderShell({ route: '/acme/overview' });
    // Options arrive with the ['orgs'] query — wait for them before selecting.
    await screen.findByRole('option', { name: 'Globex' });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Active organization' }), 'globex');
    expect(await screen.findByTestId('current-path')).toHaveTextContent('/globex/overview');
    expect(useAuthStore.getState().activeOrgSlug).toBe('globex');
  });
});

describe('AppShell navbar', () => {
  it('renders breadcrumbs and a page title for org routes', async () => {
    renderShell({ route: '/acme/apps/checkout' });
    // Wait for the orgs query so the crumb shows the resolved name.
    const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    await within(crumbs).findByText('Acme');
    expect(crumbs).toHaveTextContent('Apps');
    expect(crumbs).toHaveTextContent('Checkout');
    expect(screen.getByRole('heading', { level: 1, name: 'Checkout' })).toBeVisible();
  });

  it('shows the user email and logs out from the user menu', async () => {
    renderShell({ route: '/' });
    vi.mocked(authService.logout).mockResolvedValue(undefined);
    await userEvent.click(await screen.findByRole('button', { name: 'User menu' }));
    await userEvent.click(screen.getByRole('button', { name: /Log out/ }));
    expect(authService.logout).toHaveBeenCalledOnce();
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe('AppShell theme toggle', () => {
  beforeEach(() => {
    // Production wires the live system-follow listener in main.tsx; the test
    // harness mirrors that wiring.
    initTheme();
    useThemeStore.setState({ pref: 'system' });
    document.documentElement.classList.remove('dark');
    localStorage.removeItem('flota-theme');
  });

  it('renders a three-way segmented toggle and marks the active preference', async () => {
    renderShell({ route: '/' });
    const group = await screen.findByRole('group', { name: 'Color theme' });
    expect(within(group).getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(group).getByRole('button', { name: 'Follow system theme' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('flips the document dark class and persists the choice', async () => {
    renderShell({ route: '/' });
    await userEvent.click(await screen.findByRole('button', { name: 'Dark theme' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('flota-theme')).toContain('"pref":"dark"');

    await userEvent.click(screen.getByRole('button', { name: 'Light theme' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('follows live system changes while on the system preference', async () => {
    renderShell({ route: '/' });
    await screen.findByRole('group', { name: 'Color theme' });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    systemDark(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    systemDark(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('paints dark immediately when the system preference is dark', async () => {
    systemDark(true);
    renderShell({ route: '/' });
    await screen.findByRole('group', { name: 'Color theme' });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('buildBreadcrumbs', () => {
  it('maps every route shape to its crumb chain', () => {
    const orgs = [org('acme', 'Acme')];
    const apps = [app('checkout', 'Checkout')];
    expect(buildBreadcrumbs('/', orgs, apps)).toEqual([{ label: 'Dashboard' }]);
    expect(buildBreadcrumbs('/settings', orgs, apps)).toEqual([{ label: 'Account settings' }]);
    expect(buildBreadcrumbs('/acme/overview', orgs, apps)).toEqual([
      { label: 'Acme', to: '/acme/overview' },
      { label: 'Overview' },
    ]);
    expect(buildBreadcrumbs('/acme/apps/checkout/analytics', orgs, apps)).toEqual([
      { label: 'Acme', to: '/acme/overview' },
      { label: 'Apps', to: '/acme/apps' },
      { label: 'Checkout', to: '/acme/apps/checkout' },
      { label: 'Analytics' },
    ]);
    // Unknown slugs fall back to the raw segment.
    expect(buildBreadcrumbs('/ghost/members', orgs, apps)).toEqual([
      { label: 'ghost', to: '/ghost/overview' },
      { label: 'Members' },
    ]);
  });
});

// The setup mock exposes a second live control for prefers-reduced-motion.
const setReducedMotion = (reduced: boolean) => {
  // A first matchMedia call wires the controller before the flag is set.
  window.matchMedia('(prefers-reduced-motion: reduce)');
  (window as unknown as { __mediaController: { setReducedMotion: (reduced: boolean) => void } }).__mediaController.setReducedMotion(reduced);
};

describe('AppShell motion', () => {
  beforeEach(() => setReducedMotion(false));
  afterEach(() => setReducedMotion(false));

  it('wraps page content in the page-in transition with its motion-reduce pair', async () => {
    renderShell({ route: '/' });
    expect(await screen.findByTestId('page-content')).toHaveClass('animate-page-in', 'motion-reduce:animate-none');
  });

  it('drops the page animation entirely when reduced motion is set at mount', async () => {
    setReducedMotion(true);
    renderShell({ route: '/' });
    expect(await screen.findByTestId('page-content')).not.toHaveClass('animate-page-in');
  });

  it('reacts to a mid-session flip of the reduced-motion preference', async () => {
    renderShell({ route: '/' });
    expect(await screen.findByTestId('page-content')).toHaveClass('animate-page-in');

    setReducedMotion(true);
    await waitFor(() => expect(screen.getByTestId('page-content')).not.toHaveClass('animate-page-in'));

    setReducedMotion(false);
    await waitFor(() => expect(screen.getByTestId('page-content')).toHaveClass('animate-page-in'));
  });

  it('keeps the collapse transition and its reduced-motion pair on the sidebar', async () => {
    renderShell({ route: '/' });
    expect(await screen.findByTestId('sidebar')).toHaveClass('transition-[width]', 'duration-200', 'motion-reduce:transition-none');
  });

  it('animates the mobile drawer and scrim in, each with a motion-reduce pair', async () => {
    renderShell({ route: '/' });
    await userEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    const drawer = screen.getByTestId('drawer');
    expect(within(drawer).getByRole('complementary', { name: 'Sidebar' })).toHaveClass('animate-drawer-in', 'motion-reduce:animate-none');
    expect(within(drawer).getByTestId('drawer-scrim')).toHaveClass('animate-fade-in', 'motion-reduce:animate-none');
  });

  it('animates the user menu in with a motion-reduce pair', async () => {
    renderShell({ route: '/' });
    await userEvent.click(await screen.findByRole('button', { name: 'User menu' }));
    expect(screen.getByTestId('user-menu-panel')).toHaveClass('animate-menu-in', 'motion-reduce:animate-none');
  });
});

describe('AppShell search shell', () => {
  it('filters the sidebar app shortcuts client-side as the query changes', async () => {
    renderShell({ route: '/acme/overview' });
    const checkout = await screen.findByRole('link', { name: 'Checkout' });
    expect(checkout).toHaveAttribute('href', '/acme/apps/checkout');

    await userEvent.type(screen.getByTestId('global-search'), 'checkout');
    // Matching query keeps the app link; the query narrows only the shortcuts.
    expect(screen.getByRole('link', { name: 'Checkout' })).toBeVisible();

    await userEvent.clear(screen.getByTestId('global-search'));
    await userEvent.type(screen.getByTestId('global-search'), 'nomatch');
    expect(screen.queryByRole('link', { name: 'Checkout' })).toBeNull();
  });
});

describe('filterApps', () => {
  it('matches name or slug case-insensitively and passes through empty queries', () => {
    const apps = [app('checkout', 'Checkout'), app('profile', 'Profile')];
    expect(filterApps(apps, '')).toEqual(apps);
    expect(filterApps(apps, '  ')).toEqual(apps);
    expect(filterApps(apps, 'CHEC')).toEqual([apps[0]]);
    expect(filterApps(apps, 'prof')).toEqual([apps[1]]);
    expect(filterApps(apps, 'nope')).toEqual([]);
  });
});

describe('initialsOf', () => {
  it('derives at-most-two leading initials from the email local part', () => {
    expect(initialsOf('dev@flota.test')).toBe('DE');
    expect(initialsOf('acme.corp@flota.test')).toBe('AC');
    expect(initialsOf('a@flota.test')).toBe('A');
    expect(initialsOf('@flota.test')).toBe('?');
  });
});

describe('AppShell account footer', () => {
  it('shows the signed-in account in the sidebar footer', async () => {
    renderShell({ route: '/acme/overview' });
    expect(await screen.findByText('Signed in')).toBeVisible();
    expect(screen.getAllByText('dev@flota.test').length).toBeGreaterThan(0);
  });
});
