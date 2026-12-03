// Wire types mirroring server/internal/domain models and the api handler
// request/response shapes. Kept in lockstep with the Go JSON tags.

export type Role = 'owner' | 'admin' | 'member';
export type AppKind = 'host' | 'mini';
export type Platform = 'ios' | 'android';
export type Runtime = 'jsc' | 'hermes';
export type ReleaseStatus = 'draft' | 'published' | 'superseded' | 'rolled_back' | 'deleted';
export type ArtifactKind = 'manifest' | 'container' | 'chunk' | 'asset';
export type AnalyticsMetric = 'open' | 'download' | 'install' | 'rollback' | 'resolve_miss';

export interface Timestamped {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface User extends Timestamped {
  email: string;
  name: string;
  email_verified_at: string | null;
}

export interface Organization extends Timestamped {
  name: string;
  slug: string;
}

export interface OrgMembership {
  org: Organization;
  role: Role;
}

export interface Member extends Timestamped {
  id: string;
  email: string;
  name: string;
  role: Role;
  user_id: string;
}

export interface Invitation extends Timestamped {
  org_id: string;
  email: string;
  role: Role;
  invited_by: string;
  expires_at: string;
  accepted_at: string | null;
}

export interface APIToken extends Timestamped {
  user_id: string;
  org_id: string;
  name: string;
  prefix: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface APITokenCreated extends APIToken {
  token: string;
}

export interface App extends Timestamped {
  org_id: string;
  name: string;
  slug: string;
  kind: AppKind;
  bundle_id: string;
  min_host_version: string;
  /** Warn-only publish budget in bytes; null = no budget. */
  size_budget_bytes: number | null;
}

// Warn-only publish outcome stored on the release row when its total
// artifact size strictly exceeded the app's size budget (mirrors
// domain.BudgetWarning).
export interface BudgetWarning {
  code: 'size_budget_exceeded';
  budget_bytes: number;
  actual_bytes: number;
  previous_bytes: number | null;
}

export interface Release extends Timestamped {
  app_id: string;
  version: string;
  platform: Platform;
  runtime: Runtime;
  status: ReleaseStatus;
  release_channel: string;
  mf_manifest_key: string;
  published_at: string | null;
  rolled_back_at: string | null;
  promoted_from_release_id: string | null;
  /** Set when publish completed but the release exceeded the app's size budget. */
  budget_warning: BudgetWarning | null;
  created_by: string | null;
}

export interface ReleaseArtifact extends Timestamped {
  release_id: string;
  s3_key: string;
  sha256: string;
  size_bytes: number;
  kind: ArtifactKind;
}

export interface Channel extends Timestamped {
  app_id: string;
  name: string;
  target_release_id: string | null;
  /** Staged-rollout share of devices resolving the target (0-100, default 100). */
  rollout_percentage: number;
}

// GET /orgs/:slug/channels → 200 (server/internal/api/org_channels.go
// orgChannelView): one row per channel across the org's apps, extended with
// the owning app's slug/name and the target release's version joined
// server-side so the org table needs no per-app release fetches.
export interface OrgChannel extends Timestamped {
  app_id: string;
  app: { slug: string; name: string };
  name: string;
  target_release_id: string | null;
  target_version: string | null;
  rollout_percentage: number;
}

// GET /orgs/:slug/apps/:app/channels/:channel/history → 200
// (server/internal/api/channel_history.go channelEventView, newest first)
export type ChannelEventType = 'targeted' | 'promoted' | 'published' | 'rolled_back';

export interface ChannelTargetEvent {
  id: string;
  event_type: ChannelEventType;
  release_id: string;
  release_version: string;
  actor_id: string | null;
  actor_name: string;
  actor_email: string;
  // jsonb written by the server's event recorders (from/to release ids and
  // versions); first publishes on a fresh channel have no `from` fields.
  payload: Record<string, unknown> | null;
  created_at: string;
}

// POST /orgs/:slug/apps/:app/releases → 201
// The create response FLATTENS the release fields (Go struct embedding) and
// adds the artifact upload list — unlike GET /releases/:id, which nests them
// under `release` and `artifacts`.
export interface ArtifactUpload extends ReleaseArtifact {
  upload_url: string;
}

export interface ReleaseCreated extends Release {
  artifacts: ArtifactUpload[];
}

// GET /releases/:id → 200
export interface ReleaseWithArtifacts {
  release: Release;
  artifacts: ReleaseArtifact[];
}

// GET /orgs/:slug/apps/:app/analytics → 200 (server/internal/analytics.AggRow)
export interface AggRow {
  bucket: string;
  group: string;
  count: number;
}

// GET /orgs/:slug/apps/:app/devices → 200 (paginated)
export interface Device extends Timestamped {
  platform: string;
  model: string;
  os_version: string;
  first_seen_at: string;
  last_seen_at: string;
  // Release version of the device's most recent attributed analytics event.
  last_release_version: string | null;
}

export interface DeviceList {
  devices: Device[];
  total: number;
  limit: number;
  offset: number;
}

// GET /me/sessions → 200 (DELETE /me/sessions/:id → 200)
export interface SessionInfo {
  id: string;
  user_agent: string;
  ip: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
  revoked_at: string | null;
  // The caller's own session (cookie auth only).
  current: boolean;
}

export interface SessionList {
  sessions: SessionInfo[];
}

// GET /me → 200
export interface MeResponse {
  user: User;
  orgs: OrgMembership[];
}

// GET /orgs/:slug → 200
export interface OrgResponse {
  org: Organization;
  member_count: number;
  role: Role;
}
