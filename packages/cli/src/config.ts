/**
 * Persistent CLI state in ~/.flota/config (JSON, 0600). Holds the server
 * URL, the selected org, and the session — tokens are never echoed back
 * to the terminal (spec: sdks-cli).
 */

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface FlotaSession {
  /** Access JWT from the flota_access cookie, captured at login. */
  accessToken: string;
  /** Refresh token from the flota_refresh cookie (rotation on refresh). */
  refreshToken: string;
  email: string;
}

export interface FlotaConfig {
  serverUrl: string;
  currentOrg: string | null;
  session: FlotaSession | null;
  /** API token for CI/bearer mode (flota login --token); preferred over the session. */
  apiToken: string | null;
}

export function configDir(): string {
  return process.env.FLOTA_CONFIG_DIR ?? path.join(os.homedir(), '.flota');
}

export function configPath(): string {
  return path.join(configDir(), 'config');
}

export function emptyConfig(): FlotaConfig {
  return { serverUrl: 'http://localhost:8080', currentOrg: null, session: null, apiToken: null };
}

/** Pure: merge a partial update onto a config object. */
export function applyConfigUpdate(config: FlotaConfig, update: Partial<FlotaConfig>): FlotaConfig {
  return { ...config, ...update };
}

export async function loadConfig(): Promise<FlotaConfig> {
  try {
    const raw = await readFile(configPath(), 'utf8');
    return { ...emptyConfig(), ...(JSON.parse(raw) as Partial<FlotaConfig>) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyConfig();
    throw err; // corrupted config should surface, not silently reset
  }
}

export async function saveConfig(config: FlotaConfig): Promise<void> {
  await mkdir(configDir(), { recursive: true });
  const file = configPath();
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  // writeFile's mode only applies at creation; chmod guarantees 0600.
  await chmod(file, 0o600);
}
