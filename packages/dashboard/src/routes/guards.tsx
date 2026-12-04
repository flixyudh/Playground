import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/auth';
import { NotFoundPage } from '../pages/not-found';

// Top-level slugs that are real dashboard routes: an org sharing one can
// never be reached by URL (the static /overview and /settings outrank
// /:org), and deep paths like /settings/apps would otherwise match
// /:org/apps and render an org page for a bogus slug (Replay mx7c9gdu).
// They render the branded not-found page in place — no redirect.
const RESERVED_ORG_SLUGS = new Set(['overview', 'settings']);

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
  if (routeOrg && RESERVED_ORG_SLUGS.has(routeOrg)) {
    return <NotFoundPage />;
  }
  if (routeOrg && !known) {
    return <Navigate to={memberships.length > 0 ? `/${memberships[0]!.org.slug}/overview` : '/overview'} replace />;
  }
  if (!routeOrg && activeOrgSlug && memberships.some((m) => m.org.slug === activeOrgSlug)) {
    return <Navigate to={`/${activeOrgSlug}/overview`} replace />;
  }
  return <Outlet />;
}
