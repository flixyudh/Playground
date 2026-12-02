/**
 * Wire types mirroring the merged backend contract (server/internal/api
 * handlers, PR #1). JSON field names are the server's snake_case tags —
 * these types are the shared vocabulary the CLI imports later.
 */

export type Platform = 'ios' | 'android';
export type Runtime = 'jsc' | 'hermes';
export type AppKind = 'host' | 'mini';
export type ReleaseStatus = 'draft' | 'published' | 'superseded' | 'rolled_back' | 'deleted';
export type ArtifactKind = 'manifest' | 'container' | 'chunk' | 'asset';
export type Role = 'owner' | 'admin' | 'member';
export type EventType = 'open' | 'download' | 'install' | 'rollback' | 'resolve_miss';
export type AnalyticsMetric = EventType;
export type AnalyticsBucket = 'hour' | 'day';
export type AnalyticsGroupBy = 'release' | 'platform' | 'version';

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

export interface Membership extends Timestamped {
  org_id: string;
  user_id: string;
  role: Role;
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

export interface App extends Timestamped {
  org_id: string;
  name: string;
  slug: string;
  kind: AppKind;
  bundle_id: string;
  min_host_version: string;
  /** Warn-only publish budget in bytes; null/absent = no budget. */
  size_budget_bytes?: number | null;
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
  created_by: string | null;
  /** Set on releases created by promote: the release this one was promoted from. */
  promoted_from_release_id?: string | null;
  /** Set when publish completed but the release strictly exceeded the app's size budget. */
  budget_warning?: BudgetWarning | null;
}

export interface BudgetWarning {
  code: 'size_budget_exceeded';
  budget_bytes: number;
  actual_bytes: number;
  previous_bytes: number | null;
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

// --- Device surface (per-app key, X-FloTA-App-Key) ---

/**
 * The pinned resolve contract: exactly these keys, no more, no fewer
 * (mirrors Go TestResolveContract). `entry` is a short-lived presigned GET
 * of the app's mf-manifest.json.
 */
export interface ResolveResponse {
  app: string;
  release: string;
  channel: string;
  entry: string;
  integrity: { sha256: string };
  cache: { maxAgeSec: number };
  /**
   * Staged-rollout state, present only while a rollout is active on the
   * channel (< 100%). Read-only: the server buckets devices — the SDK
   * never decides cohorts client-side.
   */
  rollout?: { percentage: number; in_cohort: boolean };
}

export interface ResolveParams {
  channel?: string;
  platform?: Platform;
  runtime?: Runtime;
  hostVersion?: string;
  deviceId?: string;
}

export interface ResolveConflictBody {
  error: string;
  constraint: string;
}

// --- Analytics ingest / query ---

/** Wire shape of one event in a POST /device/v1/events batch. */
export interface DeviceEventInput {
  type: EventType;
  device_id?: string;
  release_id?: string;
  platform?: string;
  app_version?: string;
  occurred_at?: string;
  payload?: Record<string, unknown>;
}

/** A queued event as it travels on the wire: input plus its client UUID. */
export type WireEvent = DeviceEventInput & { id: string };

export interface IngestResult {
  accepted: number;
  duplicates: number;
}

export interface AnalyticsAggRow {
  bucket: string;
  group: string;
  count: number;
}

export interface AnalyticsQuery {
  metric?: AnalyticsMetric;
  from?: string;
  to?: string;
  groupBy?: AnalyticsBucket;
  by?: AnalyticsGroupBy;
}

// --- Control-plane responses ---

export interface MeResponse {
  user: User;
  orgs: Array<{ org: Organization; role: Role }>;
}

export interface OrgDetail {
  org: Organization;
  member_count: number;
  role: Role;
}

export interface Member {
  id: string;
  email: string;
  name: string;
  role: Role;
  user_id: string;
}

export interface DeviceKeyCreated {
  key: string;
  app_id: string;
}

export interface APITokenCreated extends APIToken {
  token: string;
}

// --- Requests ---

export interface RegisterInput {
  email: string;
  password: string;
  name?: string;
}

export interface CreateOrgInput {
  name: string;
  slug?: string;
}

export interface CreateAppInput {
  name: string;
  slug?: string;
  kind: AppKind;
  bundle_id?: string;
  min_host_version?: string;
}

export interface UpdateAppInput {
  name?: string;
  bundle_id?: string;
  min_host_version?: string;
  /** Size budget in bytes; null clears it. */
  size_budget_bytes?: number | null;
}

export interface ArtifactInput {
  filename: string;
  kind: ArtifactKind;
  content_type?: string;
  sha256?: string;
  size_bytes?: number;
}

export interface CreateReleaseInput {
  version: string;
  platform: Platform;
  runtime: Runtime;
  channel?: string;
  artifacts: ArtifactInput[];
}

export interface UploadedArtifact extends ReleaseArtifact {
  upload_url: string;
}

export interface ReleaseCreated extends Release {
  artifacts: UploadedArtifact[];
}

export interface CompleteUploadResult {
  release: Release;
  app: string;
  complete: boolean;
}

export interface CreateChannelInput {
  name: string;
}

export interface CreateInvitationInput {
  email: string;
  role: Role;
}

export interface CreateAPITokenInput {
  name: string;
}
