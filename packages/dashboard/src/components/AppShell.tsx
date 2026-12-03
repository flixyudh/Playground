import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Boxes,
  ChevronDown,
  Gauge,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { useThemeStore, type ThemePreference } from '../stores/theme';
import { authService } from '../api/services/auth';
import { orgService } from '../api/services/orgs';
import { appService } from '../api/services/apps';
import { Select } from './ui';
import { usePrefersReducedMotion } from '../lib/motion';
import type { App, Organization } from '../api/types';

interface Crumb {
  label: string;
  to?: string;
}

// Pure route → breadcrumb mapping. Org and app names resolve from the query
// caches the shell already holds; unknown slugs fall back to the raw segment.
export function buildBreadcrumbs(pathname: string, orgs: Organization[], apps: App[]): Crumb[] {
  const segments = pathname.split('/').filter(Boolean);
  // Dashboard index lives at /overview (static route, beats /:org).
  if (segments[0] === undefined) return [{ label: 'Dashboard' }];
  if (segments[0] === 'overview') return [{ label: 'Dashboard' }];
  if (segments[0] === 'settings') return [{ label: 'Account settings' }];

  const orgSlug = segments[0];
  const org = orgs.find((o) => o.slug === orgSlug);
  const crumbs: Crumb[] = [{ label: org?.name ?? orgSlug, to: `/${orgSlug}/overview` }];
  const [section, appSlug, tab] = segments.slice(1);

  if (section === undefined || section === 'overview') return [...crumbs, { label: 'Overview' }];
  if (section === 'members') return [...crumbs, { label: 'Members' }];
  if (section === 'tokens') return [...crumbs, { label: 'API tokens' }];
  if (section === 'apps') {
    const app = apps.find((a) => a.slug === appSlug);
    const appCrumbs: Crumb[] = [{ label: 'Apps', to: `/${orgSlug}/apps` }];
    if (appSlug !== undefined) {
      appCrumbs.push({ label: app?.name ?? appSlug, to: `/${orgSlug}/apps/${appSlug}` });
      if (tab === 'analytics') appCrumbs.push({ label: 'Analytics' });
      if (tab === 'settings') appCrumbs.push({ label: 'Settings' });
    }
    return [...crumbs, ...appCrumbs];
  }
  return crumbs;
}

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
    isActive ? 'bg-accent-soft font-medium text-accent-strong' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
  }`;

interface SidebarBodyProps {
  globalNav: NavItem[];
  orgNav: NavItem[];
  orgs: Organization[];
  apps: App[];
  orgSlug: string;
  collapsed: boolean;
  onSwitchOrg: (slug: string) => void;
  onToggleCollapse: () => void;
  onNavigate?: () => void;
}

// Shared sidebar content for the desktop rail and the mobile drawer.
function SidebarBody({ globalNav, orgNav, orgs, apps, orgSlug, collapsed, onSwitchOrg, onToggleCollapse, onNavigate }: SidebarBodyProps) {
  const activeOrg = orgs.find((o) => o.slug === orgSlug);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <NavLink to="/overview" className="flex items-center gap-2 text-lg font-semibold text-accent" onClick={onNavigate}>
          <Rocket className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className={collapsed ? 'sr-only' : ''}>FLOTA</span>
        </NavLink>
        <button
          type="button"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          onClick={onToggleCollapse}
          className="hidden rounded p-1 text-ink-3 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:block"
        >
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      {orgSlug !== '' ? (
        collapsed ? (
          <button
            type="button"
            title={activeOrg?.name ?? orgSlug}
            aria-label={`Active organization ${activeOrg?.name ?? orgSlug} — expand to switch`}
            onClick={onToggleCollapse}
            className="flex items-center justify-center rounded-md bg-accent-soft py-2 text-sm font-semibold text-accent-strong"
          >
            {(activeOrg?.name ?? orgSlug).charAt(0).toUpperCase()}
          </button>
        ) : (
          <Select aria-label="Active organization" value={orgSlug} onChange={(e) => onSwitchOrg(e.target.value)}>
            {orgs.map((o) => (
              <option key={o.slug} value={o.slug}>
                {o.name}
              </option>
            ))}
          </Select>
        )
      ) : null}

      <nav aria-label="Primary" className="flex flex-col gap-1">
        {globalNav.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={navLinkClass} onClick={onNavigate} title={collapsed ? item.label : undefined}>
            <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className={collapsed ? 'sr-only' : ''}>{item.label}</span>
          </NavLink>
        ))}
        {orgNav.map((item) => (
          <NavLink key={item.to} to={item.to} className={navLinkClass} onClick={onNavigate} title={collapsed ? item.label : undefined}>
            <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className={collapsed ? 'sr-only' : ''}>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      {apps.length > 0 ? (
        <section aria-label="Applications" className="flex flex-col gap-1">
          <p className={`px-3 text-xs font-medium uppercase text-ink-3 ${collapsed ? 'sr-only' : ''}`}>Apps</p>
          {apps.map((app) => (
            <NavLink key={app.id} to={`/${orgSlug}/apps/${app.slug}`} className={navLinkClass} onClick={onNavigate} title={collapsed ? app.name : undefined}>
              <Boxes className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className={`truncate ${collapsed ? 'sr-only' : ''}`}>{app.name}</span>
            </NavLink>
          ))}
        </section>
      ) : null}
    </div>
  );
}

// Persistent authenticated shell: collapsible sidebar + navbar with
// breadcrumbs, page title, user menu and theme placeholder. Mounted once
// above every authenticated route, so navigation never remounts it.
export function AppShell() {
  const { user, activeOrgSlug, setActiveOrg, clear } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const routeOrg = location.pathname.split('/')[1] ?? '';
  const orgsResult = useQuery({ queryKey: ['orgs'], queryFn: orgService.list });
  const orgs = orgsResult.data ?? [];
  // Prefer the route's org, then the persisted selection, then first membership.
  const currentSlug = routeOrg || activeOrgSlug || orgs[0]?.slug || '';
  const appsResult = useQuery({
    queryKey: ['apps', currentSlug],
    queryFn: () => appService.list(currentSlug),
    enabled: currentSlug !== '',
  });
  const apps = appsResult.data ?? [];

  const crumbs = buildBreadcrumbs(location.pathname, orgs, apps);
  const title = crumbs[crumbs.length - 1]?.label ?? 'FLOTA';

  const logout = useMutation({
    mutationFn: authService.logout,
    onSettled: () => {
      clear();
      queryClient.clear();
      navigate('/login');
    },
  });

  const switchOrg = (slug: string) => {
    setActiveOrg(slug);
    navigate(`/${slug}/overview`);
    setDrawerOpen(false);
  };

  const globalNav: NavItem[] = [
    { to: '/overview', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/settings', label: 'Settings', icon: Settings, end: true },
  ];
  const orgNav: NavItem[] =
    currentSlug === ''
      ? []
      : [
          { to: `/${currentSlug}/overview`, label: 'Overview', icon: Gauge },
          { to: `/${currentSlug}/apps`, label: 'Apps', icon: Boxes },
          { to: `/${currentSlug}/members`, label: 'Members', icon: Users },
          { to: `/${currentSlug}/tokens`, label: 'API tokens', icon: KeyRound },
        ];

  const sidebarProps = {
    globalNav,
    orgNav,
    orgs,
    apps,
    orgSlug: currentSlug,
    onSwitchOrg: switchOrg,
    onToggleCollapse: () => setCollapsed((c) => !c),
  };

  return (
    <div className="flex min-h-screen bg-page">
      <aside
        data-testid="sidebar"
        aria-label="Sidebar"
        className={`${collapsed ? 'w-16' : 'w-64'} hidden shrink-0 flex-col border-r border-edge bg-surface transition-[width] duration-200 ease-in-out motion-reduce:transition-none md:flex`}
      >
        <SidebarBody {...sidebarProps} collapsed={collapsed} />
      </aside>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 md:hidden" data-testid="drawer">
          <div data-testid="drawer-scrim" className="absolute inset-0 animate-fade-in bg-scrim motion-reduce:animate-none" aria-hidden="true" onClick={() => setDrawerOpen(false)} />
          <aside
            aria-label="Sidebar"
            className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-edge bg-surface animate-drawer-in motion-reduce:animate-none"
          >
            <button
              type="button"
              aria-label="Close navigation"
              className="absolute right-2 top-2 z-10 rounded p-1 text-ink-3 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              onClick={() => setDrawerOpen(false)}
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarBody {...sidebarProps} collapsed={false} onNavigate={() => setDrawerOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-edge bg-surface">
          <div className="flex items-center gap-3 px-4 py-3">
            <button
              type="button"
              aria-label="Open navigation"
              className="rounded p-1 text-ink-3 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:hidden"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <nav aria-label="Breadcrumb" className="hidden sm:block">
                <ol className="flex items-center gap-1 text-xs text-ink-3">
                  {crumbs.map((crumb, i) => (
                    <li key={`${crumb.label}-${i}`} className="flex items-center gap-1">
                      {i > 0 ? <span aria-hidden="true">/</span> : null}
                      {crumb.to !== undefined && i < crumbs.length - 1 ? (
                        <Link to={crumb.to} className="rounded transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                          {crumb.label}
                        </Link>
                      ) : (
                        <span aria-current="page">{crumb.label}</span>
                      )}
                    </li>
                  ))}
                </ol>
              </nav>
              <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <ThemeToggle />
              <UserMenu email={user?.email ?? ''} pending={logout.isPending} onLogout={() => logout.mutate()} />
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-6">
          {/* Keyed by pathname: each navigation remounts the wrapper and
              replays the page-in animation. Chrome only — queries live in the
              client, so keepPreviousData surfaces are untouched. */}
          <div
            key={location.pathname}
            data-testid="page-content"
            className={reducedMotion ? undefined : 'animate-page-in motion-reduce:animate-none'}
          >
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

// Segmented light/dark/system control mounted in the navbar. The three
// buttons share the toggle group; the active preference is highlighted, not
// the resolved mode, so picking 'system' is always reachable.
const THEME_OPTIONS: { value: ThemePreference; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light theme', icon: Sun },
  { value: 'system', label: 'Follow system theme', icon: Monitor },
  { value: 'dark', label: 'Dark theme', icon: Moon },
];

export function ThemeToggle() {
  const pref = useThemeStore((s) => s.pref);
  const setPref = useThemeStore((s) => s.setPref);
  return (
    <div role="group" aria-label="Color theme" data-testid="theme-toggle" className="flex items-center rounded-md border border-edge p-0.5">
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={pref === value}
          title={label}
          onClick={() => setPref(value)}
          className={`rounded px-1.5 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${pref === value ? 'bg-accent-soft text-accent-strong' : 'text-ink-3 hover:bg-surface-2 hover:text-ink'}`}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function UserMenu({ email, pending, onLogout }: { email: string; pending: boolean; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="User menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="hidden max-w-40 truncate sm:block">{email}</span>
        <ChevronDown className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open ? (
        <div data-testid="user-menu-panel" className="absolute right-0 z-50 mt-2 w-56 origin-top-right animate-menu-in rounded-md border border-edge bg-surface p-2 shadow-lg motion-reduce:animate-none">
          <p className="truncate px-2 py-1 text-xs text-ink-3">{email}</p>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            disabled={pending}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" /> {pending ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
