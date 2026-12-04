import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Gauge,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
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
  // Same route the sidebar nav labels "Settings" — one route, one name
  // (Replay mx7c14ui).
  if (segments[0] === 'settings') return [{ label: 'Settings' }];

  const orgSlug = segments[0];
  const org = orgs.find((o) => o.slug === orgSlug);
  const crumbs: Crumb[] = [{ label: org?.name ?? orgSlug, to: `/${orgSlug}/overview` }];
  const [section, appSlug, tab] = segments.slice(1);

  if (section === undefined || section === 'overview') return [...crumbs, { label: 'Overview' }];
  if (section === 'channels') return [...crumbs, { label: 'Channels' }];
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

// Pure client-side filter for the topbar search shell: narrows the sidebar's
// app shortcuts (case-insensitive on name and slug). No backend pretense —
// it only filters what the shell already holds.
export function filterApps(apps: App[], query: string): App[] {
  const q = query.trim().toLowerCase();
  if (q === '') return apps;
  return apps.filter((a) => a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q));
}

// Pure initials derivation for the design's avatar circles: leading letters
// of the email local part, at most two, uppercased.
export function initialsOf(email: string): string {
  const local = email.split('@')[0] ?? '';
  const parts = local.split(/[._\-+]/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.charAt(0) ?? '';
  const second = parts.length > 1 ? (parts[1]?.charAt(0) ?? '') : (parts[0]?.charAt(1) ?? '');
  return (first + second).toUpperCase();
}

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 rounded-sm px-3 py-2 text-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none ${
    isActive ? 'bg-accent-soft font-medium text-success' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
  }`;

interface SidebarBodyProps {
  globalNav: NavItem[];
  orgNav: NavItem[];
  orgs: Organization[];
  apps: App[];
  orgSlug: string;
  email: string;
  collapsed: boolean;
  onSwitchOrg: (slug: string) => void;
  onToggleCollapse: () => void;
  onNavigate?: () => void;
}

// Shared sidebar content for the desktop rail and the mobile drawer. Design
// skin: brand square + org switcher up top, nav, per-app shortcuts, and the
// account footer pinned to the bottom.
function SidebarBody({ globalNav, orgNav, orgs, apps, orgSlug, email, collapsed, onSwitchOrg, onToggleCollapse, onNavigate }: SidebarBodyProps) {
  const activeOrg = orgs.find((o) => o.slug === orgSlug);
  const initials = initialsOf(email);

  return (
    <div className="flex h-full flex-col justify-between">
      <div className="flex flex-col gap-4 overflow-y-auto p-4">
        <div className="flex items-center justify-between gap-2 px-1 py-1">
          <div className="flex items-center gap-2">
            <NavLink
              to="/overview"
              aria-label="FLOTA home"
              className="flex h-8 w-8 items-center justify-center rounded-sm bg-accent text-base font-bold text-accent-contrast"
              onClick={onNavigate}
            >
              F
            </NavLink>
            <div className={`flex flex-col ${collapsed ? 'sr-only' : ''}`}>
              <span className="text-sm font-semibold tracking-tight text-ink">FLOTA</span>
              {/* Always rendered with reserved height: the org name arrives
                  asynchronously with the orgs query, and its late appearance
                  shifted everything below (Replay mx7bx0lr). */}
              <span className="min-h-[14px] text-label-sm text-ink-2">{activeOrg?.name ?? ''}</span>
            </div>
          </div>
          <button
            type="button"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            onClick={onToggleCollapse}
            className="hidden rounded p-1 text-ink-2 transition-colors duration-state-change hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none md:block"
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
              className="flex items-center justify-center rounded-sm bg-accent-soft py-2 text-sm font-semibold text-success"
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
              <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className={collapsed ? 'sr-only' : ''}>{item.label}</span>
            </NavLink>
          ))}
          {orgNav.map((item) => (
            <NavLink key={item.to} to={item.to} className={navLinkClass} onClick={onNavigate} title={collapsed ? item.label : undefined}>
              <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className={collapsed ? 'sr-only' : ''}>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        {apps.length > 0 ? (
          <section aria-label="Applications" className="flex flex-col gap-1">
            <p className={`px-3 text-label-sm uppercase text-ink-3 ${collapsed ? 'sr-only' : ''}`}>Apps</p>
            {apps.map((app) => (
              <NavLink key={app.id} to={`/${orgSlug}/apps/${app.slug}`} className={navLinkClass} onClick={onNavigate} title={collapsed ? app.name : undefined}>
                <Boxes className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className={`truncate ${collapsed ? 'sr-only' : ''}`}>{app.name}</span>
              </NavLink>
            ))}
          </section>
        ) : null}
      </div>

      <div className="flex items-center gap-2 border-t border-edge p-4">
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-edge bg-surface-2 text-xs font-medium text-ink">
          {initials}
        </span>
        <div className={`flex min-w-0 flex-col ${collapsed ? 'sr-only' : ''}`}>
          <span className="truncate text-sm font-semibold text-ink">{email}</span>
          <span className="text-body-sm text-ink-2">Signed in</span>
        </div>
      </div>
    </div>
  );
}

// Pure: segment 1 is an org slug only when it isn't one of the static
// top-level routes. At /settings the segment is the literal string
// "settings" — treating it as a slug made the shell's apps query fire
// GET /api/v1/orgs/settings/apps (Replay mx7c9gdu). Exported for tests.
const STATIC_TOP_LEVEL_SEGMENTS = new Set(['overview', 'settings']);
export function orgSlugFromPath(pathname: string): string {
  const first = pathname.split('/')[1] ?? '';
  return STATIC_TOP_LEVEL_SEGMENTS.has(first) ? '' : first;
}

// Persistent authenticated shell: collapsible sidebar + navbar with
// breadcrumbs, page title, search shell, user menu and 3-way theme toggle.
// Mounted once above every authenticated route, so navigation never
// remounts it.
export function AppShell() {
  const { user, activeOrgSlug, setActiveOrg, clear } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const reducedMotion = usePrefersReducedMotion();

  const routeOrg = orgSlugFromPath(location.pathname);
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
  // The topbar search filters the sidebar's app shortcuts client-side.
  const visibleApps = filterApps(apps, searchQuery);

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
          { to: `/${currentSlug}/channels`, label: 'Channels', icon: GitBranch },
          { to: `/${currentSlug}/members`, label: 'Members', icon: Users },
          { to: `/${currentSlug}/tokens`, label: 'API tokens', icon: KeyRound },
        ];

  const sidebarProps = {
    globalNav,
    orgNav,
    orgs,
    apps: visibleApps,
    orgSlug: currentSlug,
    email: user?.email ?? '',
    onSwitchOrg: switchOrg,
    onToggleCollapse: () => setCollapsed((c) => !c),
  };

  return (
    <div className="flex min-h-screen bg-page">
      <aside
        data-testid="sidebar"
        aria-label="Sidebar"
        // Sticky: long pages (account settings with its session rows) scroll
        // under the pinned rail instead of scrolling it away (Replay
        // mx7c6wno).
        className={`${collapsed ? 'w-16' : 'w-[260px]'} hidden shrink-0 flex-col border-r border-edge bg-surface transition-[width] duration-200 ease-in-out motion-reduce:transition-none md:sticky md:top-0 md:h-screen md:flex`}
      >
        <SidebarBody {...sidebarProps} collapsed={collapsed} />
      </aside>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 md:hidden" data-testid="drawer">
          <div data-testid="drawer-scrim" className="absolute inset-0 animate-fade-in bg-scrim motion-reduce:animate-none" aria-hidden="true" onClick={() => setDrawerOpen(false)} />
          <aside
            aria-label="Sidebar"
            className="absolute inset-y-0 left-0 flex w-[260px] flex-col border-r border-edge bg-surface animate-drawer-in motion-reduce:animate-none"
          >
            <button
              type="button"
              aria-label="Close navigation"
              className="absolute right-2 top-2 z-10 rounded p-1 text-ink-3 transition-colors duration-state-change hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              onClick={() => setDrawerOpen(false)}
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarBody {...sidebarProps} collapsed={false} onNavigate={() => setDrawerOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 h-16 border-b border-edge bg-surface">
          <div className="flex h-full items-center gap-3 px-6">
            <button
              type="button"
              aria-label="Open navigation"
              className="rounded p-1 text-ink-3 transition-colors duration-state-change hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:hidden"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-1.5">
              <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-body-sm text-ink-2 sm:flex">
                {crumbs.map((crumb, i) => (
                  <span key={`${crumb.label}-${i}`} className="flex items-center gap-1.5">
                    {i > 0 ? <ChevronRight className="h-4 w-4 text-ink-2" aria-hidden="true" /> : null}
                    {crumb.to !== undefined && i < crumbs.length - 1 ? (
                      <Link to={crumb.to} className="rounded transition-colors duration-state-change hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                        {crumb.label}
                      </Link>
                    ) : (
                      <span aria-current="page">{crumb.label}</span>
                    )}
                  </span>
                ))}
              </nav>
              <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <label className="relative hidden items-center md:flex">
                <span className="sr-only">Global search</span>
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-2" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search apps…"
                  data-testid="global-search"
                  className="w-64 rounded-sm border border-edge bg-surface-2 py-1.5 pl-9 pr-3 text-body-sm text-ink placeholder:text-ink-2 focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
              </label>
              <ThemeToggle />
              <UserMenu email={user?.email ?? ''} pending={logout.isPending} onLogout={() => logout.mutate()} />
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-8">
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
    <div role="group" aria-label="Color theme" data-testid="theme-toggle" className="flex items-center rounded-sm border border-edge p-0.5">
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={pref === value}
          title={label}
          onClick={() => setPref(value)}
          className={`rounded px-1.5 py-1 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none ${pref === value ? 'bg-accent-soft text-success' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'}`}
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
        className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-ink-2 transition-colors duration-state-change hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full border border-edge bg-accent-soft text-xs font-medium text-success">
          {initialsOf(email)}
        </span>
        <span className="hidden max-w-40 truncate sm:block">{email}</span>
        <ChevronDown className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open ? (
        <div data-testid="user-menu-panel" className="absolute right-0 z-20 mt-2 w-56 origin-top-right animate-menu-in rounded-md border border-edge bg-surface p-2 shadow-lg motion-reduce:animate-none">
          <p className="truncate px-2 py-1 text-xs text-ink-3">{email}</p>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            disabled={pending}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-ink-2 transition-colors duration-state-change hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" /> {pending ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
