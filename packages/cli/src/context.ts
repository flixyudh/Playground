/**
 * Command context: builds the SDK's FlotaClient from stored config and
 * carries the output options every command shares. The client is lazily
 * constructed so tests can stub it without touching the filesystem.
 */

import { FlotaClient } from '@flota/sdk';
import { loadConfig, type FlotaConfig } from './config.js';
import { CliError } from './errors.js';

export interface GlobalOptions {
  json: boolean;
  page: number;
  server: string | undefined;
}

export interface CommandContext {
  config: FlotaConfig;
  client: FlotaClient;
  opts: GlobalOptions;
}

/** Build a client for an already-signed-in session; 401-grade error otherwise. */
export function clientFrom(config: FlotaConfig, overrideServer?: string): FlotaClient {
  if (!config.session) {
    throw new CliError('Not signed in. Run \'flota login\' first.', 2);
  }
  const baseUrl = overrideServer ?? config.serverUrl;
  return new FlotaClient({
    baseUrl,
    auth: { kind: 'bearer', token: config.session.accessToken },
  });
}

export async function createContext(opts: GlobalOptions): Promise<CommandContext> {
  const config = await loadConfig();
  if (opts.server) config.serverUrl = opts.server;
  return { config, client: clientFrom(config, opts.server), opts };
}
