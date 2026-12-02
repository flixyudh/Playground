/**
 * Org member + invitation commands — thin wrappers over the SDK client
 * methods that existed since PR #3 but had no CLI exposure (candidate C5).
 */

import type { FlotaClient } from '@flota/sdk';
import type { Role } from '@flota/sdk';
import { toCliError } from './errors.js';
import {
  invitationRows,
  memberRows,
  printJson,
  printTable,
  type PrintOptions,
} from './output.js';

export interface OrgOnlyOptions extends PrintOptions {
  page: number;
  org?: string;
}

export async function runMemberList(
  client: FlotaClient,
  org: string,
  opts: OrgOnlyOptions,
): Promise<void> {
  try {
    const members = await client.listMembers(org);
    if (opts.json) {
      printJson(members, opts);
      return;
    }
    printTable(['USER ID', 'EMAIL', 'NAME', 'ROLE'], memberRows(members), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}

export interface MemberAddInput {
  email: string;
  role: Role;
}

export async function runMemberAdd(
  client: FlotaClient,
  org: string,
  input: MemberAddInput,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const member = await client.addMember(org, { email: input.email, role: input.role });
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`added ${member.email} to ${org} as ${member.role}`);
    } else {
      printJson(member, printOpts);
    }
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runMemberSetRole(
  client: FlotaClient,
  org: string,
  userId: string,
  role: Role,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const member = await client.setMemberRole(org, userId, { role });
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`${member.email} is now ${member.role} in ${org}`);
    } else {
      printJson(member, printOpts);
    }
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runMemberRemove(
  client: FlotaClient,
  org: string,
  userId: string,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    await client.removeMember(org, userId);
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`removed ${userId} from ${org}`);
    }
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runInvitationList(
  client: FlotaClient,
  org: string,
  opts: OrgOnlyOptions,
): Promise<void> {
  try {
    const invitations = await client.listInvitations(org);
    if (opts.json) {
      printJson(invitations, opts);
      return;
    }
    printTable(['EMAIL', 'ROLE', 'STATUS', 'EXPIRES'], invitationRows(invitations), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}

export interface InvitationCreateInput {
  email: string;
  role: Role;
}

export async function runInvitationCreate(
  client: FlotaClient,
  org: string,
  input: InvitationCreateInput,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const invitation = await client.createInvitation(org, {
      email: input.email,
      role: input.role,
    });
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`invited ${invitation.email} to ${org} as ${invitation.role} (expires ${invitation.expires_at})`);
    } else {
      printJson(invitation, printOpts);
    }
  } catch (err) {
    throw toCliError(err);
  }
}
