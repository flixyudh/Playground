import { createApiClient } from './client';
import { useAuthStore } from '../stores/auth';

// Single axios instance shared by every service; a 401 clears the session and
// sends the browser to /login (last-visited path preserved).
export const api = createApiClient(() => {
  useAuthStore.getState().clear();
  if (!window.location.pathname.startsWith('/login')) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(`/login?next=${next}`);
  }
});
