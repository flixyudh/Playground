import axios, { AxiosError, type AxiosInstance } from 'axios';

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

export function createApiClient(onUnauthorized: () => void): AxiosInstance {
  const client = axios.create({
    baseURL: import.meta.env.PUBLIC_API_BASE_URL || '/api/v1',
    withCredentials: true, // http-only session cookies travel with every call
  });

  client.interceptors.response.use(
    (response) => response,
    (error: AxiosError) => {
      const status = error.response?.status;
      const path = error.config?.url ?? '';
      if (status === 401 && !ANON_PATHS.some((p) => path.endsWith(p))) {
        onUnauthorized();
      }
      return Promise.reject(toApiError(error));
    },
  );
  return client;
}
