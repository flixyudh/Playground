/**
 * FlotaClient — typed control-plane surface over /api/v1. The CLI imports
 * this client, so the API is never hand-wrapped twice (spec: sdks-cli).
 */

import { ApiError, HttpClient, type FetchLike, type FlotaAuth, type RequestOptions } from './http.js';
import type { Environment } from './environments.js';
import type {
  AnalyticsAggRow,
  AnalyticsQuery,
  APIToken,
  APITokenCreated,
  App,
  Channel,
  CompleteUploadResult,
  CreateAPITokenInput,
  CreateAppInput,
  CreateChannelInput,
  CreateInvitationInput,
  CreateOrgInput,
  CreateReleaseInput,
  DeviceKeyCreated,
  Invitation,
  Member,
  MeResponse,
  OrgDetail,
  Organization,
  RegisterInput,
  Release,
  ReleaseArtifact,
  ReleaseCreated,
  Role,
  UpdateAppInput,
  UploadedArtifact,
  User,
} from './types.js';

const V1 = '/api/v1';

export interface FlotaClientOptions {
  baseUrl: string;
  auth: FlotaAuth;
  fetchImpl?: FetchLike;
}

/** Upload bytes to a presigned PUT URL minted by the release draft endpoint. */
export type UploadData = Blob | ArrayBuffer | Uint8Array;

export interface UploadFile {
  filename: string;
  kind: CreateReleaseInput['artifacts'][number]['kind'];
  sha256?: string;
  data: UploadData;
}

/** Byte length of any accepted upload payload. */
export function uploadByteLength(data: UploadData): number {
  if (data instanceof Blob) return data.size;
  if (data instanceof Uint8Array) return data.byteLength;
  return data.byteLength; // ArrayBuffer
}

export class FlotaClient {
  private readonly http: HttpClient;
  private readonly fetchImpl: FetchLike;

  constructor(opts: FlotaClientOptions) {
    this.http = new HttpClient(opts.baseUrl, opts.auth, opts.fetchImpl);
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private req<T>(opts: RequestOptions): Promise<T> {
    return this.http.request<T>(opts);
  }

  // --- auth ---

  register(input: RegisterInput): Promise<User> {
    return this.req<User>({ method: 'POST', path: `${V1}/auth/register`, body: input });
  }

  login(input: { email: string; password: string }): Promise<User> {
    return this.req<User>({ method: 'POST', path: `${V1}/auth/login`, body: input });
  }

  logout(): Promise<{ logged_out: boolean }> {
    return this.req<{ logged_out: boolean }>({ method: 'POST', path: `${V1}/auth/logout` });
  }

  /** Present the refresh cookie; the server rotates the refresh token. */
  refresh(): Promise<User> {
    return this.req<User>({ method: 'POST', path: `${V1}/auth/refresh` });
  }

  verifyEmail(input: { token: string }): Promise<{ verified: boolean }> {
    return this.req<{ verified: boolean }>({ method: 'POST', path: `${V1}/auth/verify-email`, body: input });
  }

  resendVerification(input: { email: string }): Promise<{ sent: boolean }> {
    return this.req<{ sent: boolean }>({ method: 'POST', path: `${V1}/auth/resend-verification`, body: input });
  }

  forgotPassword(input: { email: string }): Promise<{ sent: boolean }> {
    return this.req<{ sent: boolean }>({ method: 'POST', path: `${V1}/auth/forgot-password`, body: input });
  }

  resetPassword(input: { token: string; new_password: string }): Promise<{ reset: boolean }> {
    return this.req<{ reset: boolean }>({ method: 'POST', path: `${V1}/auth/reset-password`, body: input });
  }

  changePassword(input: { current_password: string; new_password: string }): Promise<{ changed: boolean }> {
    return this.req<{ changed: boolean }>({ method: 'POST', path: `${V1}/auth/change-password`, body: input });
  }

  me(): Promise<MeResponse> {
    return this.req<MeResponse>({ method: 'GET', path: `${V1}/me` });
  }

  // --- orgs ---

  createOrg(input: CreateOrgInput): Promise<Organization> {
    return this.req<Organization>({ method: 'POST', path: `${V1}/orgs`, body: input });
  }

  listOrgs(): Promise<Organization[]> {
    return this.req<Organization[]>({ method: 'GET', path: `${V1}/orgs` });
  }

  getOrg(slug: string): Promise<OrgDetail> {
    return this.req<OrgDetail>({ method: 'GET', path: `${V1}/orgs/${slug}` });
  }

  updateOrg(slug: string, input: { name: string }): Promise<Organization> {
    return this.req<Organization>({ method: 'PATCH', path: `${V1}/orgs/${slug}`, body: input });
  }

  deleteOrg(slug: string): Promise<{ deleted: boolean }> {
    return this.req<{ deleted: boolean }>({ method: 'DELETE', path: `${V1}/orgs/${slug}` });
  }

  listMembers(slug: string): Promise<Member[]> {
    return this.req<Member[]>({ method: 'GET', path: `${V1}/orgs/${slug}/members` });
  }

  addMember(slug: string, input: { email: string; role: Role }): Promise<Member> {
    return this.req<Member>({ method: 'POST', path: `${V1}/orgs/${slug}/members`, body: input });
  }

  setMemberRole(slug: string, userID: string, input: { role: Role }): Promise<Member> {
    return this.req<Member>({ method: 'PATCH', path: `${V1}/orgs/${slug}/members/${userID}`, body: input });
  }

  removeMember(slug: string, userID: string): Promise<{ removed: boolean }> {
    return this.req<{ removed: boolean }>({ method: 'DELETE', path: `${V1}/orgs/${slug}/members/${userID}` });
  }

  // --- invitations ---

  listInvitations(slug: string): Promise<Invitation[]> {
    return this.req<Invitation[]>({ method: 'GET', path: `${V1}/orgs/${slug}/invitations` });
  }

  createInvitation(slug: string, input: CreateInvitationInput): Promise<Invitation> {
    return this.req<Invitation>({ method: 'POST', path: `${V1}/orgs/${slug}/invitations`, body: input });
  }

  acceptInvitation(input: { token: string }): Promise<Member> {
    return this.req<Member>({ method: 'POST', path: `${V1}/invitations/accept`, body: input });
  }

  // --- api tokens ---

  createAPIToken(slug: string, input: CreateAPITokenInput): Promise<APITokenCreated> {
    return this.req<APITokenCreated>({ method: 'POST', path: `${V1}/orgs/${slug}/api-tokens`, body: input });
  }

  listAPITokens(slug: string): Promise<APIToken[]> {
    return this.req<APIToken[]>({ method: 'GET', path: `${V1}/orgs/${slug}/api-tokens` });
  }

  revokeAPIToken(slug: string, id: string): Promise<{ revoked: boolean }> {
    return this.req<{ revoked: boolean }>({ method: 'DELETE', path: `${V1}/orgs/${slug}/api-tokens/${id}` });
  }

  // --- apps ---

  listApps(orgSlug: string): Promise<App[]> {
    return this.req<App[]>({ method: 'GET', path: `${V1}/orgs/${orgSlug}/apps` });
  }

  createApp(orgSlug: string, input: CreateAppInput): Promise<App> {
    return this.req<App>({ method: 'POST', path: `${V1}/orgs/${orgSlug}/apps`, body: input });
  }

  getApp(orgSlug: string, appSlug: string): Promise<App> {
    return this.req<App>({ method: 'GET', path: `${V1}/orgs/${orgSlug}/apps/${appSlug}` });
  }

  updateApp(orgSlug: string, appSlug: string, input: UpdateAppInput): Promise<App> {
    return this.req<App>({ method: 'PATCH', path: `${V1}/orgs/${orgSlug}/apps/${appSlug}`, body: input });
  }

  deleteApp(orgSlug: string, appSlug: string): Promise<{ deleted: boolean }> {
    return this.req<{ deleted: boolean }>({ method: 'DELETE', path: `${V1}/orgs/${orgSlug}/apps/${appSlug}` });
  }

  /** Mint or rotate the device key; the plaintext is shown exactly once. */
  mintDeviceKey(orgSlug: string, appSlug: string): Promise<DeviceKeyCreated> {
    return this.req<DeviceKeyCreated>({
      method: 'POST',
      path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/device-key`,
    });
  }

  // --- channels ---

  listChannels(orgSlug: string, appSlug: string): Promise<Channel[]> {
    return this.req<Channel[]>({ method: 'GET', path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/channels` });
  }

  createChannel(orgSlug: string, appSlug: string, input: CreateChannelInput): Promise<Channel> {
    return this.req<Channel>({
      method: 'POST',
      path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/channels`,
      body: input,
    });
  }

  /**
   * Set a channel's staged-rollout percentage (0-100). Below 100 the server
   * buckets devices and serves out-of-cohort devices the channel's previous
   * servable release; the SDK never buckets client-side.
   */
  updateChannelRollout(orgSlug: string, appSlug: string, channel: string, rolloutPercentage: number): Promise<Channel> {
    return this.req<Channel>({
      method: 'PATCH',
      path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/channels/${channel}`,
      body: { rollout_percentage: rolloutPercentage },
    });
  }

  // --- releases ---

  listReleases(orgSlug: string, appSlug: string): Promise<Release[]> {
    return this.req<Release[]>({ method: 'GET', path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/releases` });
  }

  /** Create a draft release; the response carries presigned PUT URLs per artifact. */
  createRelease(orgSlug: string, appSlug: string, input: CreateReleaseInput): Promise<ReleaseCreated> {
    return this.req<ReleaseCreated>({
      method: 'POST',
      path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/releases`,
      body: input,
    });
  }

  getRelease(id: string): Promise<{ release: Release; artifacts: ReleaseArtifact[] }> {
    return this.req<{ release: Release; artifacts: ReleaseArtifact[] }>({ method: 'GET', path: `${V1}/releases/${id}` });
  }

  completeUpload(id: string): Promise<CompleteUploadResult> {
    return this.req<CompleteUploadResult>({ method: 'POST', path: `${V1}/releases/${id}/complete-upload` });
  }

  publish(id: string): Promise<Release> {
    return this.req<Release>({ method: 'POST', path: `${V1}/releases/${id}/publish` });
  }

  /** Metadata-only rollback: re-points the channel, never deletes objects. */
  rollback(id: string): Promise<Release> {
    return this.req<Release>({ method: 'POST', path: `${V1}/releases/${id}/rollback` });
  }

  /**
   * Promote a release to a later environment (staging → beta → production).
   * The server creates a new release in the target environment sharing this
   * release's artifact ids (no bytes move), records
   * `promoted_from_release_id` provenance, and moves the target channel
   * pointer — reusing the publish machinery. Same-environment and backward
   * promotes are refused server-side; `canPromoteTo` mirrors that rule.
   */
  promoteRelease(orgSlug: string, appSlug: string, releaseId: string, to: Environment): Promise<Release> {
    return this.req<Release>({
      method: 'POST',
      path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/releases/${releaseId}/promote`,
      body: { to },
    });
  }

  deleteRelease(id: string): Promise<{ deleted: boolean }> {
    return this.req<{ deleted: boolean }>({ method: 'DELETE', path: `${V1}/releases/${id}` });
  }

  /**
   * Full draft→upload→complete flow: creates the draft, PUTs every file to
   * its presigned URL, then asks the server to verify storage. Publishing
   * stays a separate, deliberate step.
   */
  async uploadRelease(
    orgSlug: string,
    appSlug: string,
    input: { version: string; platform: CreateReleaseInput['platform']; runtime: CreateReleaseInput['runtime']; channel?: string; files: UploadFile[] },
  ): Promise<{ created: ReleaseCreated; completed: CompleteUploadResult }> {
    if (input.files.length === 0) {
      throw new Error('uploadRelease needs at least one file');
    }
    const created = await this.createRelease(orgSlug, appSlug, {
      version: input.version,
      platform: input.platform,
      runtime: input.runtime,
      channel: input.channel,
      artifacts: input.files.map((f) => ({
        filename: f.filename,
        kind: f.kind,
        sha256: f.sha256,
        size_bytes: uploadByteLength(f.data),
      })),
    });
    for (const file of input.files) {
      const target = matchUpload(created.artifacts, file.filename);
      await uploadArtifact(this.fetchImpl, target.upload_url, file.data);
    }
    const completed = await this.completeUpload(created.id);
    return { created, completed };
  }

  // --- analytics ---

  queryAnalytics(orgSlug: string, appSlug: string, query: AnalyticsQuery = {}): Promise<AnalyticsAggRow[]> {
    return this.req<AnalyticsAggRow[]>({
      method: 'GET',
      path: `${V1}/orgs/${orgSlug}/apps/${appSlug}/analytics`,
      query: {
        metric: query.metric,
        from: query.from,
        to: query.to,
        groupBy: query.groupBy,
        by: query.by,
      },
    });
  }
}

/** Pure: find the presigned upload for a file by its key suffix. */
export function matchUpload(artifacts: UploadedArtifact[], filename: string): UploadedArtifact {
  const match = artifacts.find((a) => a.s3_key.endsWith(`/${filename}`) || a.s3_key.endsWith(filename));
  if (!match) {
    throw new Error(`server returned no presigned upload for ${filename}`);
  }
  return match;
}

/**
 * PUT the bytes to a presigned URL. The server signs with
 * application/octet-stream, so the content type is fixed here.
 */
export async function uploadArtifact(fetchImpl: FetchLike, url: string, data: UploadData): Promise<void> {
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: data instanceof Uint8Array ? new Uint8Array(data) : data,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text, `presigned upload failed: ${res.status}`);
  }
}
