/** Shared test doubles: a fake FlotaClient (vi.fn per method) and fixture rows. */

import { vi } from 'vitest';
import type { FlotaClient } from '@flota/sdk';
import type { App, Channel, Organization, Release } from '@flota/sdk';

export function makeOrg(slug: string, name = slug): Organization {
  return {
    id: `org_${slug}`,
    name,
    slug,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

export function makeApp(slug: string, orgId = 'org_acme'): App {
  return {
    id: `app_${slug}`,
    org_id: orgId,
    name: slug,
    slug,
    kind: 'host',
    bundle_id: `com.example.${slug}`,
    min_host_version: '5.4.0',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

export function makeRelease(id: string, version: string, status: Release['status'], channel = 'production'): Release {
  return {
    id,
    app_id: 'app_checkout',
    version,
    platform: 'ios',
    runtime: 'hermes',
    status,
    release_channel: channel,
    mf_manifest_key: `apps/checkout/${version}/mf-manifest.json`,
    published_at: status === 'draft' ? null : '2026-01-02T00:00:00Z',
    rolled_back_at: null,
    created_by: 'user_1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

export function makeChannel(name: string, targetReleaseId: string | null): Channel {
  return {
    id: `ch_${name}`,
    app_id: 'app_checkout',
    name,
    target_release_id: targetReleaseId,
    rollout_percentage: 100,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

/** A FlotaClient stand-in: every method the CLI calls is a vi.fn. */
export function fakeClient(overrides: Partial<Record<keyof FlotaClient, unknown>> = {}): FlotaClient {
  const base = {
    listOrgs: vi.fn(async () => [makeOrg('acme')]),
    getOrg: vi.fn(async (slug: string) => ({ org: makeOrg(slug), member_count: 1, role: 'owner' as const })),
    createOrg: vi.fn(async (input: { name: string }) => makeOrg(input.name.toLowerCase(), input.name)),
    listMembers: vi.fn(async () => [makeMember()]),
    addMember: vi.fn(async (_org: string, input: { email: string; role: string }) => makeMember(input.email, input.role)),
    setMemberRole: vi.fn(async (_org: string, _userId: string, input: { role: string }) => makeMember('set@acme.io', input.role)),
    removeMember: vi.fn(async () => ({ removed: true })),
    listInvitations: vi.fn(async () => [makeInvitation()]),
    createInvitation: vi.fn(async (_org: string, input: { email: string; role: string }) => makeInvitation(input.email, input.role)),
    listAPITokens: vi.fn(async () => [makeAPIToken()]),
    mintDeviceKey: vi.fn(async () => ({ key: 'flotadev_secret', app_id: 'app_checkout' })),
    queryAnalytics: vi.fn(async () => [{ bucket: '2026-01-01T00:00:00Z', group: 'all', count: 5 }]),
    listApps: vi.fn(async () => [makeApp('checkout')]),
    createApp: vi.fn(async (_org: string, input: { name: string }) => makeApp(input.name.toLowerCase())),
    createAPIToken: vi.fn(async () => ({
      id: 'tok_1', user_id: 'u', org_id: 'o', name: 'ci', prefix: 'flota_abc',
      scopes: [], last_used_at: null, revoked_at: null,
      created_at: '', updated_at: '', token: 'flota_secret',
    })),
    revokeAPIToken: vi.fn(async () => ({ revoked: true })),
    listReleases: vi.fn(async () => [
      makeRelease('rel-2', '1.1.0', 'published'),
      makeRelease('rel-1', '1.0.0', 'superseded'),
    ]),
    listChannels: vi.fn(async () => [makeChannel('production', 'rel-2')]),
    getRelease: vi.fn(async (id: string) => ({
      release: makeRelease(id, '1.0.0', 'published'),
      artifacts: [],
    })),
    publish: vi.fn(async (id: string) => makeRelease(id, '1.0.0', 'published')),
    promoteRelease: vi.fn(async (_org: string, _app: string, id: string, to: string) => ({
      ...makeRelease('rel-promoted', '1.0.0', 'published', to),
      promoted_from_release_id: id,
    })),
    rollback: vi.fn(async (id: string) => makeRelease(id, '1.0.0', 'rolled_back')),
    deleteRelease: vi.fn(async () => ({ deleted: true })),
    updateChannelRollout: vi.fn(async (_org: string, _app: string, channel: string, pct: number) => ({
      ...makeChannel(channel, 'rel-2'),
      rollout_percentage: pct,
    })),
    uploadRelease: vi.fn(async () => ({
      created: { ...makeRelease('rel-new', '1.2.0', 'draft'), artifacts: [{ ...makeRelease('rel-new', '1.2.0', 'draft'), upload_url: 'https://r2.example/put' }] },
      completed: { release: makeRelease('rel-new', '1.2.0', 'draft'), app: 'checkout', complete: true },
    })),
    me: vi.fn(async () => ({
      user: { id: 'u1', email: 'dev@acme.io', name: 'Dev', email_verified_at: null, created_at: '', updated_at: '' },
      orgs: [{ org: makeOrg('acme'), role: 'owner' as const }],
    })),
    logout: vi.fn(async () => ({ logged_out: true })),
  };
  return { ...base, ...overrides } as unknown as FlotaClient;
}

export function makeMember(email = 'dev@acme.io', role = 'member'): import('@flota/sdk').Member {
  return { id: `m_${email}`, email, name: email.split('@')[0] ?? email, role: role as import('@flota/sdk').Role, user_id: 'u1' };
}

export function makeInvitation(email = 'new@acme.io', role = 'member'): import('@flota/sdk').Invitation {
  return {
    id: `inv_${email}`, org_id: 'org_acme', email, role: role as import('@flota/sdk').Role,
    invited_by: 'u1', expires_at: '2026-01-08T00:00:00Z', accepted_at: null,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
}

export function makeAPIToken(): import('@flota/sdk').APIToken {
  return {
    id: 'tok_1', user_id: 'u1', org_id: 'org_acme', name: 'ci', prefix: 'flota_abc',
    scopes: [], last_used_at: null, revoked_at: null,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
}

export function makeArtifact(s3Key: string, sha256: string, sizeBytes: number, kind: import('@flota/sdk').ReleaseArtifact['kind'] = 'container'): import('@flota/sdk').ReleaseArtifact {
  return {
    id: `art_${s3Key}`, release_id: 'rel-1', s3_key: s3Key, sha256, size_bytes: sizeBytes, kind,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
}
