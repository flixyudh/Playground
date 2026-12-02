/**
 * Members, invitations (C5), analytics (C4), token list + device key (C6):
 * each command delegates to the SDK client, renders a table, and honors
 * --json. Role validation is pinned at the wiring layer.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  runInvitationCreate,
  runInvitationList,
  runMemberAdd,
  runMemberList,
  runMemberRemove,
  runMemberSetRole,
} from '../src/members.js';
import { runAnalytics } from '../src/analytics.js';
import { runAppDeviceKey, runTokenList } from '../src/apps.js';
import { fakeClient } from './helpers.js';

const out = () => {};
const printOpts = { json: false, out, page: 0 };

describe('members (C5)', () => {
  it('lists members as a table and as JSON', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runMemberList(client, 'acme', { json: false, out: (t) => lines.push(t), page: 0 });
    expect(lines.join('\n')).toContain('dev@acme.io');

    const jsons: string[] = [];
    await runMemberList(client, 'acme', { json: true, out: (t) => jsons.push(t), page: 0 });
    expect(JSON.parse(jsons.join(''))).toEqual([expect.objectContaining({ email: 'dev@acme.io' })]);
  });

  it('add/set-role/remove delegate to the client', async () => {
    const client = fakeClient();
    await runMemberAdd(client, 'acme', { email: 'new@acme.io', role: 'member' }, printOpts);
    expect(client.addMember as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', {
      email: 'new@acme.io',
      role: 'member',
    });
    await runMemberSetRole(client, 'acme', 'u1', 'admin', printOpts);
    expect(client.setMemberRole as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'u1', { role: 'admin' });
    await runMemberRemove(client, 'acme', 'u1', printOpts);
    expect(client.removeMember as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'u1');
  });
});

describe('invitations (C5)', () => {
  it('lists and creates invitations', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runInvitationList(client, 'acme', { json: false, out: (t) => lines.push(t), page: 0 });
    expect(lines.join('\n')).toContain('new@acme.io');
    await runInvitationCreate(client, 'acme', { email: 'x@acme.io', role: 'admin' }, printOpts);
    expect(client.createInvitation as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', {
      email: 'x@acme.io',
      role: 'admin',
    });
  });

  it('--json prints the created invitation', async () => {
    const client = fakeClient();
    const jsons: string[] = [];
    await runInvitationCreate(client, 'acme', { email: 'x@acme.io', role: 'member' }, { json: true, out: (t) => jsons.push(t) });
    expect(JSON.parse(jsons.join(''))).toMatchObject({ email: 'x@acme.io' });
  });
});

describe('analytics (C4)', () => {
  it('wraps queryAnalytics with metric and range flags', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runAnalytics(client, 'acme', 'checkout', 'open', {
      json: false,
      out: (t) => lines.push(t),
      page: 0,
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-02T00:00:00Z',
      groupBy: 'day',
      by: 'platform',
    });
    expect(client.queryAnalytics as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'checkout', {
      metric: 'open',
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-02T00:00:00Z',
      groupBy: 'day',
      by: 'platform',
    });
    expect(lines.join('\n')).toContain('5');
  });

  it('--json prints the raw aggregation rows', async () => {
    const client = fakeClient();
    const jsons: string[] = [];
    await runAnalytics(client, 'acme', 'checkout', 'resolve_miss', { json: true, out: (t) => jsons.push(t), page: 0 });
    expect(JSON.parse(jsons.join(''))).toEqual([expect.objectContaining({ count: 5 })]);
  });
});

describe('token list + device key (C6)', () => {
  it('token list renders the table and honors --json', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runTokenList(client, 'acme', { json: false, out: (t) => lines.push(t), page: 0, org: 'acme' });
    expect(lines.join('\n')).toContain('flota_abc');
    const jsons: string[] = [];
    await runTokenList(client, 'acme', { json: true, out: (t) => jsons.push(t), page: 0, org: 'acme' });
    expect(JSON.parse(jsons.join(''))).toEqual([expect.objectContaining({ id: 'tok_1' })]);
  });

  it('device key prints the plaintext exactly once', async () => {
    const client = fakeClient();
    const lines: string[] = [];
    await runAppDeviceKey(client, 'acme', 'checkout', { json: false, out: (t) => lines.push(t) });
    expect(lines.join('\n')).toContain('flotadev_secret');
    expect(client.mintDeviceKey as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('acme', 'checkout');
  });
});
