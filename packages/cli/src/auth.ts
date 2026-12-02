/**
 * Auth commands: login/logout/whoami. Login POSTs email+password through
 * the SDK and persists the session cookies the server sets (the CLI reads
 * them off the response headers itself — fetch hides Set-Cookie from the
 * SDK's HttpClient, so the login flow uses its own fetch call).
 */

import { ApiError } from '@flota/sdk';
import type { FlotaClient } from '@flota/sdk';
import { applyConfigUpdate, loadConfig, saveConfig, type FlotaConfig, type FlotaSession } from './config.js';
import { toCliError } from './errors.js';
import { printJson, type PrintOptions } from './output.js';

export interface LoginDeps {
  fetchImpl: typeof fetch;
  /** Captures the session exactly once; injected for tests. */
  capture: (session: FlotaSession) => Promise<void>;
  prompt: () => Promise<{ email: string; password: string; serverUrl: string }>;
  /** Non-interactive overrides (flags/stdin); empty when absent. */
  nonInteractive?: { email?: string; password?: string; serverUrl?: string };
}

/** Pure-ish: extract the two session cookies from a login response. */
export function sessionFromResponse(
  headers: Headers,
  email: string,
): FlotaSession | null {
  // Multiple Set-Cookie headers need getSetCookie (Node 18.14+).
  const cookies = headers.getSetCookie();
  let accessToken: string | undefined;
  let refreshToken: string | undefined;
  for (const cookie of cookies) {
    const [pair] = cookie.split(';');
    const [name, value] = (pair ?? '').split('=');
    if (name === 'flota_access') accessToken = value;
    if (name === 'flota_refresh') refreshToken = value;
  }
  if (!accessToken || !refreshToken) return null;
  return { accessToken, refreshToken, email };
}

export async function runLogin(deps: LoginDeps): Promise<{ email: string }> {
  const ni = deps.nonInteractive;
  const prompted = ni?.email && ni?.password ? null : await deps.prompt();
  const email = ni?.email ?? prompted?.email ?? '';
  const password = ni?.password ?? prompted?.password ?? '';
  const serverUrl = ni?.serverUrl ?? prompted?.serverUrl ?? '';
  if (!email || !password || !serverUrl) {
    throw new Error('login needs email, password, and server URL');
  }
  const res = await deps.fetchImpl(`${serverUrl.replace(/\/$/, '')}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new ApiError(res.status, await res.text().catch(() => undefined));
  }
  const session = sessionFromResponse(res.headers, email);
  if (!session) {
    throw new Error('login succeeded but the server sent no session cookies');
  }
  const config = await loadConfig();
  await deps.capture(session);
  await saveConfig(applyConfigUpdate(config, { serverUrl, session }));
  return { email };
}

export async function runLogout(client: FlotaClient, config: FlotaConfig): Promise<void> {
  try {
    await client.logout();
  } finally {
    // The local session is dead regardless of server state.
    await saveConfig(applyConfigUpdate(config, { session: null }));
  }
}

export interface TokenLoginDeps {
  client: FlotaClient;
  serverUrl: string;
  token: string;
}

/**
 * Token login for CI: verify the token with a real API call (me), then
 * persist it as bearer credentials. The token is never echoed back.
 */
export async function runTokenLogin(deps: TokenLoginDeps): Promise<void> {
  try {
    await deps.client.me();
  } catch (err) {
    throw toCliError(err);
  }
  const config = await loadConfig();
  await saveConfig(
    applyConfigUpdate(config, {
      serverUrl: deps.serverUrl,
      apiToken: deps.token,
      session: null,
    }),
  );
}

export async function runWhoami(
  client: FlotaClient,
  config: FlotaConfig,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const me = await client.me();
    if (printOpts.json) {
      printJson({ ...me, current_org: config.currentOrg }, printOpts);
      return;
    }
    const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
    sink(`signed in as ${me.user.email} (${me.user.name})`);
    for (const { org, role } of me.orgs) {
      const marker = org.slug === config.currentOrg ? ' *' : '';
      sink(`  ${org.slug}  ${role}${marker}`);
    }
    sink('  (* current org)');
  } catch (err) {
    throw toCliError(err);
  }
}
