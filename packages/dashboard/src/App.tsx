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

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
  },
});

// Exported for tests (route precedence: static /overview beats /:org).
export const routes: RouteObject[] = [
  // Public marketing landing — outside the shell and the auth guard.
  { path: '/', element: <LandingPage /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/invite', element: <InviteAcceptPage /> },
  {
    // One persistent shell: navigating between /overview, /settings and the
    // /:org subtree never unmounts it (guards stay nested below).
    element: <RequireAuth />,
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
];

const router = createBrowserRouter(routes);

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
