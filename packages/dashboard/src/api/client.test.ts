import axios, { type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './client';

// The interceptor's refresh runs on a bare axios instance — these tests
// stub axios's global adapter so both the shared client and the refresh
// call hit a scripted backend.

interface Call {
  method: string;
  url: string;
}

type Handler = (call: Call, config: InternalAxiosRequestConfig) => Pick<AxiosResponse, 'status' | 'data'>;

function installAdapter(handler: Handler) {
  const calls: Call[] = [];
  const adapter: AxiosAdapter = async (config) => {
    const call = { method: config.method ?? 'GET', url: config.url ?? '' };
    calls.push(call);
    const out = handler(call, config);
    const response: AxiosResponse = {
      status: out.status,
      data: out.data,
      statusText: String(out.status),
      headers: {},
      config,
    };
    if (response.status >= 400) {
      // Mirror axios: non-2xx rejects with an AxiosError carrying the response.
      throw Object.assign(new axios.AxiosError(`status ${response.status}`), { config, response });
    }
    return response;
  };
  // The refresh posts to an absolute base+path; the shared client prefixes
  // baseURL. Normalize on the pathname for handler dispatch.
  const raw = axios.defaults.adapter;
  axios.defaults.adapter = (config) => {
    config.url = normalize(config.url);
    return adapter(config);
  };
  return { calls, restore: () => { axios.defaults.adapter = raw; } };
}

function normalize(url: string | undefined): string {
  const raw = url ?? '';
  if (raw.startsWith('http')) {
    try {
      return new URL(raw).pathname;
    } catch {
      return raw;
    }
  }
  return raw;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('silent refresh (F3)', () => {
  it('replays the original request once after a successful refresh', async () => {
    const { calls, restore } = installAdapter((call) => {
      if (call.url.endsWith('/auth/refresh')) return { status: 204, data: null };
      if (call.url.endsWith('/me')) {
        // First /me hits the expired token; the replay sees a valid session.
        const seen = calls.filter((c) => c.url.endsWith('/me')).length;
        return seen <= 1 ? { status: 401, data: { error: 'token expired' } } : { status: 200, data: { email: 'dev@flota.test' } };
      }
      return { status: 500, data: null };
    });
    const onUnauthorized = vi.fn();
    const client = createApiClient(onUnauthorized);

    const res = await client.get('/me');
    expect(res.status).toBe(200);
    expect(onUnauthorized).not.toHaveBeenCalled();
    // Original + replay, and exactly one refresh between them.
    expect(calls.filter((c) => c.url.endsWith('/me')).length).toBe(2);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh')).length).toBe(1);
    restore();
  });

  it('redirects to login only when the refresh itself fails', async () => {
    const { restore } = installAdapter(() => ({ status: 401, data: { error: 'session invalid' } }));
    const onUnauthorized = vi.fn();
    const client = createApiClient(onUnauthorized);

    await expect(client.get('/me')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    restore();
  });

  it('queues concurrent 401s behind a single refresh', async () => {
    const { calls, restore } = installAdapter((call) => {
      if (call.url.endsWith('/auth/refresh')) return { status: 204, data: null };
      const seen = calls.filter((c) => c.url.endsWith('/me')).length;
      return seen <= 2 ? { status: 401, data: { error: 'token expired' } } : { status: 200, data: { ok: true } };
    });
    const onUnauthorized = vi.fn();
    const client = createApiClient(onUnauthorized);

    const [a, b, c] = await Promise.all([client.get('/me'), client.get('/me'), client.get('/me')]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(c.status).toBe(200);
    expect(calls.filter((x) => x.url.endsWith('/auth/refresh')).length).toBe(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
    restore();
  });

  it('does not refresh anonymous paths', async () => {
    const { calls, restore } = installAdapter(() => ({ status: 401, data: { error: 'bad credentials' } }));
    const onUnauthorized = vi.fn();
    const client = createApiClient(onUnauthorized);

    await expect(client.post('/auth/login')).rejects.toMatchObject({ status: 401 });
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh')).length).toBe(0);
    expect(onUnauthorized).not.toHaveBeenCalled();
    restore();
  });
});
