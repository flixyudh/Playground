// Client-side mirror of the server's promote gate (domain.CanPromote) and
// the release size metrics the detail panel shows.
import type { Release, ReleaseArtifact } from '../api/types';
import { isEnvironment, laterEnvironments } from './environments';

// A release is promotable when it is on a servable status and an
// environment channel that has a later environment. Returns the legal
// target environments (empty = not promotable).
export function promoteTargets(release: Release): string[] {
  if (release.status !== 'published' && release.status !== 'superseded') return [];
  return laterEnvironments(release.release_channel);
}

// The release to diff sizes against: the previous release on the same
// channel, by creation order.
export function priorReleaseOnChannel(releases: Release[], release: Release): Release | null {
  const earlier = releases
    .filter((r) => r.release_channel === release.release_channel && r.created_at < release.created_at)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return earlier[0] ?? null;
}

export function totalBytes(artifacts: ReleaseArtifact[]): number {
  return artifacts.reduce((sum, a) => sum + a.size_bytes, 0);
}

// Bytes delta between two releases' artifact sets (negative = shrank).
export function sizeDelta(current: number, prior: number | null): number | null {
  if (prior == null) return null;
  return current - prior;
}

// True when the release row belongs to one of the reserved environments.
export function onEnvironmentChannel(release: Release): boolean {
  return isEnvironment(release.release_channel);
}

// Latest servable version for an app's releases list (Apps table's
// "Latest Version" column): the newest release by creation order whose
// status is published or superseded — drafts and rollbacks never shipped
// to devices, so they are not "the latest version" a device resolves.
export function latestServableVersion(releases: Release[]): string | null {
  const servable = releases
    .filter((r) => r.status === 'published' || r.status === 'superseded')
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return servable[0]?.version ?? null;
}

// --- Size budgets (warn-only; mirrors domain.SizeBudgetWarning) ---

const BYTES_PER_MB = 1024 * 1024;

// The budget input is edited in MB and stored as whole bytes.
export function mbToBytes(mb: number): number {
  return Math.round(mb * BYTES_PER_MB);
}

export function bytesToMb(bytes: number): number {
  return bytes / BYTES_PER_MB;
}

// Strictly-greater comparison, exactly the server's: exactly-equal sums do
// not warn.
export function budgetStatus(actual: number, budget: number): 'under' | 'at' | 'over' {
  if (actual > budget) return 'over';
  if (actual === budget) return 'at';
  return 'under';
}
