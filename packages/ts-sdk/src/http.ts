/**
 * Fetch-based HTTP layer — the SDK's only I/O mechanism (zero runtime deps).
 * Cookie mode sends credentials for browser/dashboard sessions; Bearer mode
 * authenticates CLI/automation via API tokens.
 */

export type FlotaAuth = { kind: 'bearer'; token: string } | { kind: 'cookie' };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Thrown for any non-2xx response. `body` is the parsed JSON error body. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown, message?: string) {
    super(message ?? `API error ${status}: ${errorMessage(body)}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** Pure: extract a human message from the server's {\"error\": \"…\"} body. */
export function errorMessage(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const err = (body as { error: unknown }).error;
    if (typeof err === 'string') return err;
  }
  return 'request failed';
}

/** Pure: parse a response body, returning raw text when it is not JSON. */
export function parseJsonBody(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Pure: build the request URL; undefined query values are omitted. */
export function buildUrl(baseUrl: string, opts: RequestOptions): string {
  const base = baseUrl.replace(/\/$/, '');
  let url = `${base}${opts.path}`;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(opts.query ?? {})) {
    if (value !== undefined) params.set(key, value);
  }
  const qs = params.toString();
  if (qs !== '') url += `?${qs}`;
  return url;
}

export class HttpClient {
  private readonly baseUrl: string;
  private readonly auth: FlotaAuth;
  private readonly fetchImpl: FetchLike;

  constructor(baseUrl: string, auth: FlotaAuth, fetchImpl: FetchLike = defaultFetch) {
    this.baseUrl = baseUrl;
    this.auth = auth;
    this.fetchImpl = fetchImpl;
  }

  async request<T>(opts: RequestOptions): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
    if (this.auth.kind === 'bearer') {
      headers['Authorization'] = `Bearer ${this.auth.token}`;
    }
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const res = await this.fetchImpl(buildUrl(this.baseUrl, opts), {
      method: opts.method,
      headers,
      body,
      credentials: this.auth.kind === 'cookie' ? 'include' : 'same-origin',
    });
    const text = await res.text();
    const parsed = parseJsonBody(text);
    if (!res.ok) {
      throw new ApiError(res.status, parsed);
    }
    return parsed as T;
  }
}

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  // Referenced lazily so tests can inject a fake without touching globals.
  return fetch(input, init);
}
