import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { RequireAuth, RequireOrg } from './routes/guards';
import { AppShell } from './components/AppShell';
import { DashboardHome, MembersPage, OrgOverview, TokensPage } from './pages/org';
import { AppsListPage } from './pages/apps';
import { AppDetailPage } from './pages/app-detail';
import { AccountSettingsPage } from './pages/settings';
import { ForgotPasswordPage, InviteAcceptPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from './pages/auth';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
  },
});

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/invite', element: <InviteAcceptPage /> },
  {
    // One persistent shell: navigating between the index, /settings and the
    // /:org subtree never unmounts it (guards stay nested below).
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <DashboardHome /> },
          { path: '/settings', element: <AccountSettingsPage /> },
          {
            element: <RequireOrg />,
            children: [
              {
                path: '/:org',
                children: [
                  { path: 'overview', element: <OrgOverview /> },
                  { path: 'members', element: <MembersPage /> },
                  { path: 'tokens', element: <TokensPage /> },
                  { path: 'apps', element: <AppsListPage /> },
                  { path: 'apps/:app', element: <AppDetailPage tab="releases" /> },
                  { path: 'apps/:app/analytics', element: <AppDetailPage tab="analytics" /> },
                  { path: 'apps/:app/settings', element: <AppDetailPage tab="settings" /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]);

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
