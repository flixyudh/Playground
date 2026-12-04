import { Link, useRouteError } from 'react-router-dom';
import { Button } from '../components/ui';

// Branded not-found / error boundary (F2b): unknown URLs and route errors
// land here instead of React Router's raw default error. No redirects — a
// constructed URL like /settings/apps shows this page as-is (guessing intent
// with redirects masks real bugs). Serves double duty: catch-all route
// element and the route table's errorElement.
export function NotFoundPage() {
  // Defined for the errorElement role; the render carries no error detail —
  // the message belongs in the console, not on a user-facing page.
  useRouteError();
  return (
    <div className="flex min-h-screen items-center justify-center bg-page px-4">
      <div className="w-full max-w-sm rounded-lg border border-edge bg-surface p-8 text-center shadow-sm">
        <p className="text-label-md uppercase text-ink-3">404</p>
        <h1 className="mt-2 text-headline-md text-ink">Page not found</h1>
        <p className="mt-2 text-body-sm text-ink-2">That URL doesn't match anything in the dashboard. It may have moved, or it never existed.</p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link to="/">
            <Button>Go home</Button>
          </Link>
          <Link to="/overview">
            <Button variant="secondary">Dashboard</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
