import { NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { authService } from '../api/services/auth';
import { orgService } from '../api/services/orgs';
import { Select } from './ui';

// Authenticated shell: top bar with org switcher, org-scoped nav below.
export function AppLayout() {
  const { user, memberships, activeOrgSlug, setActiveOrg, clear } = useAuthStore();
  const params = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Prefer the route's org, then the persisted selection, then first membership.
  const routeOrg = params['org'] ?? '';
  const membershipsResult = useQuery({ queryKey: ['orgs'], queryFn: orgService.list });
  const orgs = membershipsResult.data ?? [];
  const currentSlug = routeOrg || activeOrgSlug || orgs[0]?.slug || '';
  const current = orgs.find((o) => o.slug === currentSlug);

  const logout = useMutation({
    mutationFn: authService.logout,
    onSettled: () => {
      clear();
      queryClient.clear();
      navigate('/login');
    },
  });

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-4">
            <NavLink to="/" className="text-lg font-semibold text-indigo-600">FLOTA</NavLink>
            {orgs.length > 0 ? (
              <Select
                aria-label="Active organization"
                className="w-56"
                value={currentSlug}
                onChange={(e) => {
                  const slug = e.target.value;
                  setActiveOrg(slug);
                  navigate(`/${slug}/overview`);
                }}
              >
                {orgs.map((o) => (
                  <option key={o.slug} value={o.slug}>{o.name}</option>
                ))}
              </Select>
            ) : null}
          </div>
          <div className="flex items-center gap-3 text-sm text-slate-600">
            <span>{user?.email}</span>
            <button type="button" onClick={() => logout.mutate()} className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-slate-100">
              <LogOut className="h-4 w-4" /> Log out
            </button>
          </div>
        </div>
        {routeOrg ? (
          <nav className="mx-auto flex max-w-6xl gap-4 px-6 pb-2 text-sm">
            {[
              { to: `/${routeOrg}/overview`, label: 'Overview' },
              { to: `/${routeOrg}/members`, label: 'Members' },
            ].map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => (isActive ? 'border-b-2 border-indigo-600 pb-1 font-medium text-indigo-700' : 'pb-1 text-slate-600 hover:text-slate-900')}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        ) : null}
      </header>
      <main className="mx-auto max-w-6xl px-6 py-6">
        <Outlet context={{ org: currentSlug, role: memberships.find((m) => m.org.slug === currentSlug)?.role }} />
      </main>
      {current == null && membershipsResult.isSuccess && orgs.length === 0 ? (
        <p className="mx-auto max-w-6xl px-6 text-sm text-slate-500">No organizations yet — create one to get started.</p>
      ) : null}
    </div>
  );
}
