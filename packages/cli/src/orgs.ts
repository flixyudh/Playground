/**
 * Org commands: create, list, switch. Switch only records the slug in the
 * local config — the server re-checks membership on every request.
 */

import type { FlotaClient, Organization } from '@flota/sdk';
import { applyConfigUpdate, saveConfig, type FlotaConfig } from './config.js';
import { toCliError } from './errors.js';
import { printJson, printTable, orgRows, type PrintOptions } from './output.js';

export interface OrgListOptions extends PrintOptions {
  page: number;
}

export async function runOrgList(client: FlotaClient, opts: OrgListOptions): Promise<void> {
  try {
    const orgs = await client.listOrgs();
    if (opts.json) {
      printJson(orgs, opts);
      return;
    }
    printTable(['SLUG', 'NAME', 'ROLE'], orgRows(orgs), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runOrgCreate(
  client: FlotaClient,
  config: FlotaConfig,
  name: string,
  slug: string | undefined,
  printOpts: PrintOptions,
): Promise<Organization> {
  try {
    const org = await client.createOrg({ name, slug });
    await saveConfig(applyConfigUpdate(config, { currentOrg: org.slug }));
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`created org ${org.slug} — it is now your current org`);
    } else {
      printJson(org, printOpts);
    }
    return org;
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runOrgSwitch(
  client: FlotaClient,
  config: FlotaConfig,
  slug: string,
): Promise<void> {
  try {
    // Verify membership before persisting the choice.
    const detail = await client.getOrg(slug);
    await saveConfig(applyConfigUpdate(config, { currentOrg: detail.org.slug }));
    const sink = (text: string) => process.stdout.write(`${text}\n`);
    sink(`current org is now ${detail.org.slug} (${detail.member_count} members, you are ${detail.role})`);
  } catch (err) {
    throw toCliError(err);
  }
}
