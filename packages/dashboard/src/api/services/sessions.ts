import { api } from '../index';
import type { SessionList } from '../types';

// The caller's own sessions. Revocation is metadata-only server-side; the
// revoked session's next request 401s.
export const sessionService = {
  list: (): Promise<SessionList> => api.get<SessionList>('/me/sessions').then((r) => r.data),
  revoke: (id: string): Promise<void> => api.delete(`/me/sessions/${id}`).then(() => undefined),
};
