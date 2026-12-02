/**
 * App + token commands. Both are org-scoped and thin over the SDK client;
 * --json prints the raw API response for scripting.
 */

import type { FlotaClient } from '@flota/sdk';
import type { App, APITokenCreated } from '@flota/sdk';
import { toCliError } from './errors.js';
import { appRows, printJson, printTable, type PrintOptions } from './output.js';

export interface OrgScopedOptions extends PrintOptions {
  org: string | undefined;
  page: number;
}

/** Resolve the org slug from the flag or the stored current org. */
export function requireOrg(currentOrg: string | null, orgFlag?: string): string {
  const slug = orgFlag ?? currentOrg;
  if (!slug) {
    throw new Error("no org selected — pass --org <slug> or run 'flota org switch <slug>'");
  }
  return slug;
}

export async function runAppList(
  client: FlotaClient,
  opts: OrgScopedOptions,
  currentOrg: string | null,
): Promise<void> {
  try {
    const org = requireOrg(currentOrg, opts.org);
    const apps = await client.listApps(org);
    if (opts.json) {
      printJson(apps, opts);
      return;
    }
    printTable(['SLUG', 'NAME', 'KIND', 'BUNDLE ID'], appRows(apps), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}

export interface AppRegisterInput {
  name: string;
  slug: string | undefined;
  kind: 'host' | 'mini';
  bundleId: string | undefined;
  minHostVersion: string | undefined;
}

export async function runAppRegister(
  client: FlotaClient,
  org: string,
  input: AppRegisterInput,
  printOpts: PrintOptions,
): Promise<App> {
  try {
    const app = await client.createApp(org, {
      name: input.name,
      slug: input.slug,
      kind: input.kind,
      bundle_id: input.bundleId,
      min_host_version: input.minHostVersion,
    });
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`registered app ${app.slug} (${app.kind}) in org ${org}`);
    } else {
      printJson(app, printOpts);
    }
    return app;
  } catch (err) {
    throw toCliError(err);
  }
}

export interface TokenCreateInput {
  name: string;
}

export async function runTokenCreate(
  client: FlotaClient,
  org: string,
  input: TokenCreateInput,
  printOpts: PrintOptions,
): Promise<APITokenCreated> {
  try {
    const created = await client.createAPIToken(org, { name: input.name });
    if (!printOpts.json) {
      // The plaintext token is shown exactly once and never re-fetched.
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`token created (prefix ${created.prefix}). Save it now — it is not shown again:`);
      sink(created.token);
    } else {
      printJson(created, printOpts);
    }
    return created;
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runTokenRevoke(
  client: FlotaClient,
  org: string,
  id: string,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    await client.revokeAPIToken(org, id);
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`token ${id} revoked`);
    }
  } catch (err) {
    throw toCliError(err);
  }
}
