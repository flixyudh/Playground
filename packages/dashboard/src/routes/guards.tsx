import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/auth';

// Unauthenticated visitors land on /login and return to where they were.
export function RequireAuth() {
  const user = useAuthStore((s) => s.user);
  const location = useLocation();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

// Org-scoped pages need an active membership; the slug must be one the user
// actually belongs to.
export function RequireOrg() {
  const { user, memberships, activeOrgSlug } = useAuthStore();
  const location = useLocation();
  const routeOrg = location.pathname.split('/')[1];
  const known = memberships.some((m) => m.org.slug === routeOrg);
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (routeOrg && !known) {
    return <Navigate to={memberships.length > 0 ? `/${memberships[0]!.org.slug}/overview` : '/overview'} replace />;
  }
  if (!routeOrg && activeOrgSlug && memberships.some((m) => m.org.slug === activeOrgSlug)) {
    return <Navigate to={`/${activeOrgSlug}/overview`} replace />;
  }
  return <Outlet />;
}
