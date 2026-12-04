import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createBrowserRouter, type RouteObject } from 'react-router-dom';
import { RequireAuth, RequireOrg } from './routes/guards';
import { AppShell } from './components/AppShell';
import { DashboardHome, MembersPage, OrgOverview, TokensPage } from './pages/org';
import { OrgChannelsPage } from './pages/channels';
import { AppsListPage, RegisterAppPage } from './pages/apps';
import { AppDetailPage, ReleaseDetailPage } from './pages/app-detail';
import { AccountSettingsPage } from './pages/settings';
import { ForgotPasswordPage, InviteAcceptPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from './pages/auth';
import { LandingPage } from './pages/landing';
import { NotFoundPage } from './pages/not-found';
import { ApiError } from './api/client';

// 4xx responses are deterministic — a 404 retried is a 404 twice (Replay
// mx7bhbi3). Only server-class failures earn a retry.
export function retryOnServerError(failureCount: number, error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : 0;
  if (status >= 400 && status < 500) return false;
  return failureCount < 1;
}

const queryClient = new QueryClient({
  defaultOptions: {
    // Shared staleTime: a query fetched within 30s is reused on remount, so
    // invitations/apps/releases/orgs stop refetching on every navigation
    // (Replay mx7fs88v/mx7eec18/mx7ebnf0/mx7dx1t2).
    queries: { retry: retryOnServerError, staleTime: 30_000, refetchOnWindowFocus: false },
  },
});

// Exported for tests (route precedence: static /overview beats /:org).
// Every top-level entry carries the branded errorElement: unknown URLs and
// render errors show the design-system not-found page, never React Router's
// raw default error.
export const routes: RouteObject[] = [
  // Public marketing landing — outside the shell and the auth guard.
  { path: '/', element: <LandingPage />, errorElement: <NotFoundPage /> },
  { path: '/login', element: <LoginPage />, errorElement: <NotFoundPage /> },
  { path: '/register', element: <RegisterPage />, errorElement: <NotFoundPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage />, errorElement: <NotFoundPage /> },
  { path: '/reset-password', element: <ResetPasswordPage />, errorElement: <NotFoundPage /> },
  { path: '/verify-email', element: <VerifyEmailPage />, errorElement: <NotFoundPage /> },
  { path: '/invite', element: <InviteAcceptPage />, errorElement: <NotFoundPage /> },
  {
    // One persistent shell: navigating between /overview, /settings and the
    // /:org subtree never unmounts it (guards stay nested below).
    element: <RequireAuth />,
    errorElement: <NotFoundPage />,
    children: [
      {
        element: <AppShell />,
        children: [
          // Static /overview outranks /:org (org slug "overview" is not a
          // membership); the shell is the dashboard index.
          { path: '/overview', element: <DashboardHome /> },
          { path: '/settings', element: <AccountSettingsPage /> },
          {
            element: <RequireOrg />,
            children: [
              {
                path: '/:org',
                children: [
                  { path: 'overview', element: <OrgOverview /> },
                  { path: 'channels', element: <OrgChannelsPage /> },
                  { path: 'members', element: <MembersPage /> },
                  { path: 'tokens', element: <TokensPage /> },
                  { path: 'apps', element: <AppsListPage /> },
                  // Static "new" outranks the :app segment (React Router
                  // ranks static paths above dynamic ones).
                  { path: 'apps/new', element: <RegisterAppPage /> },
                  { path: 'apps/:app', element: <AppDetailPage tab="releases" /> },
                  { path: 'apps/:app/analytics', element: <AppDetailPage tab="analytics" /> },
                  { path: 'apps/:app/devices', element: <AppDetailPage tab="devices" /> },
                  { path: 'apps/:app/settings', element: <AppDetailPage tab="settings" /> },
                  { path: 'apps/:app/releases/:releaseId', element: <ReleaseDetailPage /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  // Unknown URLs (constructed ones like /settings/apps included): the
  // branded not-found page — no redirect, no raw router error.
  { path: '*', element: <NotFoundPage />, errorElement: <NotFoundPage /> },
];

const router = createBrowserRouter(routes);

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
