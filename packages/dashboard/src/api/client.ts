import axios, { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Extract the API's {"error": msg} body into an ApiError.
export function toApiError(err: unknown): ApiError {
  if (axios.isAxiosError(err)) {
    const body: unknown = err.response?.data;
    const message =
      typeof body === 'object' && body !== null && 'error' in body && typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : err.message;
    return new ApiError(message, err.response?.status ?? 0);
  }
  return new ApiError(err instanceof Error ? err.message : 'unexpected error', 0);
}

// Login (and any other anonymous-allowed path) must not trigger the redirect.
const ANON_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/forgot-password', '/auth/reset-password', '/auth/verify-email', '/auth/resend-verification'];

const BASE_URL = import.meta.env.PUBLIC_API_BASE_URL || '/api/v1';

type RetriedConfig = InternalAxiosRequestConfig & { _retriedAfterRefresh?: boolean };

// Single-flight silent refresh (F3, Replay mx7e7wq9): one in-flight
// POST /auth/refresh at a time; concurrent 401s queue behind the same
// promise. Runs on a bare axios instance — routing the refresh through the
// shared client would re-enter its own 401 interceptor. The session cookies
// travel automatically (withCredentials); the server rotates both.
let refreshInFlight: Promise<boolean> | null = null;
function refreshSession(): Promise<boolean> {
  if (refreshInFlight === null) {
    refreshInFlight = axios
      .post(`${BASE_URL}/auth/refresh`, null, { withCredentials: true })
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export function createApiClient(onUnauthorized: () => void): AxiosInstance {
  const client = axios.create({
    baseURL: BASE_URL,
    withCredentials: true, // http-only session cookies travel with every call
  });

  client.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const config = error.config as RetriedConfig | undefined;
      const status = error.response?.status;
      const path = config?.url ?? '';
      if (status === 401 && config && !config._retriedAfterRefresh && !ANON_PATHS.some((p) => path.endsWith(p))) {
        // Access token expired: refresh silently, then replay the original
        // request exactly once. Only a failed refresh signs the user out.
        const refreshed = await refreshSession();
        if (refreshed) {
          config._retriedAfterRefresh = true;
          return client.request(config);
        }
        onUnauthorized();
      }
      return Promise.reject(toApiError(error));
    },
  );
  return client;
}
