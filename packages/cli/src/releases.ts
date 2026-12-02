/**
 * Release + channel commands. The upload flow composes the SDK's release
 * client (draft → presigned PUT → complete-upload → publish); the CLI adds
 * progress rendering and the publish confirmation. Rollback always asks.
 */

import type { FlotaClient, Release, ReleaseArtifact } from '@flota/sdk';
import { canPromoteTo, isEnvironment, ENVIRONMENTS } from '@flota/sdk';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { toCliError, CliError } from './errors.js';
import {
  artifactRows,
  channelRows,
  printJson,
  printTable,
  releaseRows,
  type PrintOptions,
} from './output.js';

export interface ListOptions extends PrintOptions {
  org: string | undefined;
  page: number;
  /** Environment filter: matches releases whose channel is this name. */
  env?: string;
}

/** Pure: filter releases to one environment channel (undefined = all). */
export function filterByEnv(releases: Release[], env: string | undefined): Release[] {
  if (!env) return releases;
  return releases.filter((r) => r.release_channel === env);
}

/** Resolve the org slug from the flag or the stored current org. */
export function requireOrg(config: { currentOrg: string | null }, orgFlag?: string): string {
  const slug = orgFlag ?? config.currentOrg;
  if (!slug) {
    throw new Error("no org selected — pass --org <slug> or run 'flota org switch <slug>'");
  }
  return slug;
}

export async function runReleaseList(
  client: FlotaClient,
  org: string,
  app: string,
  opts: ListOptions,
): Promise<void> {
  try {
    const all = await client.listReleases(org, app);
    const releases = filterByEnv(all, opts.env);
    if (opts.json) {
      printJson(releases, opts);
      return;
    }
    printTable(['VERSION', 'PLATFORM', 'RUNTIME', 'STATUS', 'CHANNEL'], releaseRows(releases), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}

// --- show ---

/** Show one release with its artifacts (sha256, size, kind). */
export async function runReleaseShow(
  client: FlotaClient,
  id: string,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const { release, artifacts } = await client.getRelease(id);
    if (printOpts.json) {
      printJson({ release, artifacts }, printOpts);
      return;
    }
    const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
    sink(`${release.id}  v${release.version}  ${release.platform}/${release.runtime}  ${release.status}  channel ${release.release_channel}`);
    if (artifacts.length === 0) {
      sink('  no artifacts');
      return;
    }
    printTable(
      ['FILE', 'KIND', 'SIZE', 'SHA256'],
      artifactRows(artifacts),
      0,
      printOpts,
    );
  } catch (err) {
    throw toCliError(err);
  }
}

// --- diff ---

export interface ArtifactDiff {
  added: Array<{ filename: string; sha256: string; size: number }>;
  removed: Array<{ filename: string; sha256: string; size: number }>;
  changed: Array<{ filename: string; from: string; to: string; deltaBytes: number }>;
  unchanged: string[];
}

/** Pure: compare two artifact sets by filename — added/removed/changed/unchanged. */
export function diffArtifacts(
  before: ReleaseArtifact[],
  after: ReleaseArtifact[],
): ArtifactDiff {
  const beforeByName = new Map(before.map((a) => [a.s3_key, a]));
  const afterByName = new Map(after.map((a) => [a.s3_key, a]));
  const diff: ArtifactDiff = { added: [], removed: [], changed: [], unchanged: [] };
  for (const [name, a] of afterByName) {
    const prev = beforeByName.get(name);
    if (!prev) {
      diff.added.push({ filename: name, sha256: a.sha256, size: a.size_bytes });
    } else if (prev.sha256 !== a.sha256) {
      diff.changed.push({
        filename: name,
        from: prev.sha256,
        to: a.sha256,
        deltaBytes: a.size_bytes - prev.size_bytes,
      });
    } else {
      diff.unchanged.push(name);
    }
  }
  for (const [name, a] of beforeByName) {
    if (!afterByName.has(name)) {
      diff.removed.push({ filename: name, sha256: a.sha256, size: a.size_bytes });
    }
  }
  return diff;
}

/** Compare two releases' artifact sets client-side (no backend round-trip). */
export async function runReleaseDiff(
  client: FlotaClient,
  idA: string,
  idB: string,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const [a, b] = await Promise.all([client.getRelease(idA), client.getRelease(idB)]);
    const diff = diffArtifacts(a.artifacts, b.artifacts);
    if (printOpts.json) {
      printJson({ from: idA, to: idB, ...diff }, printOpts);
      return;
    }
    const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
    sink(`diff ${idA} (v${a.release.version}) → ${idB} (v${b.release.version})`);
    for (const add of diff.added) sink(`  + ${add.filename} (${add.size} bytes)`);
    for (const rem of diff.removed) sink(`  - ${rem.filename} (${rem.size} bytes)`);
    for (const ch of diff.changed) {
      const sign = ch.deltaBytes >= 0 ? '+' : '';
      sink(`  ~ ${ch.filename} sha changed ${sign}${ch.deltaBytes} bytes`);
    }
    for (const same of diff.unchanged) sink(`  = ${same}`);
  } catch (err) {
    throw toCliError(err);
  }
}

// --- delete ---

/** Delete a release after an explicit confirmation (destructive, irreversible). */
export async function runReleaseDelete(
  client: FlotaClient,
  id: string,
  confirm: { confirm: (id: string, version: string) => Promise<boolean> },
  printOpts: PrintOptions,
): Promise<{ deleted: boolean }> {
  try {
    const { release } = await client.getRelease(id);
    const ok = await confirm.confirm(id, release.version);
    if (!ok) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink('delete cancelled — nothing changed');
      return { deleted: false };
    }
    await client.deleteRelease(id);
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`deleted release ${id} (${release.version})`);
    } else {
      printJson({ deleted: true }, printOpts);
    }
    return { deleted: true };
  } catch (err) {
    throw toCliError(err);
  }
}

// --- upload ---

export interface UploadPlan {
  version: string;
  platform: 'ios' | 'android';
  runtime: 'jsc' | 'hermes';
  channel: string;
  files: Array<{ path: string; kind: 'manifest' | 'container' | 'chunk' | 'asset' }>;
}

export interface UploadProgress {
  /** Called per file with its index, total, and path. */
  onFileStart?: (index: number, total: number, path: string) => void;
  onFileDone?: (index: number, total: number, path: string) => void;
  onStage?: (stage: 'draft' | 'upload' | 'complete' | 'publish') => void;
}

export interface PublishChoice {
  /** Interactive prompt result; scripts pass true/false explicitly. */
  confirm: (releaseId: string, version: string) => Promise<boolean>;
}

/** Pure: hex sha256 of a byte buffer — pins artifact integrity at upload. */
export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Orchestrate draft → presigned PUTs (via the SDK's uploadRelease, which
 * streams the file bytes through its own fetch) → complete-upload →, only
 * after an explicit yes, publish. Each file's sha256 is computed here and
 * sent in the ArtifactInput so the server can pin integrity at upload.
 */
export async function runReleaseUpload(
  client: FlotaClient,
  org: string,
  app: string,
  plan: UploadPlan,
  progress: UploadProgress,
  publish: PublishChoice,
  printOpts: PrintOptions,
): Promise<{ release: Release; published: boolean }> {
  try {
    progress.onStage?.('draft');
    const files = [];
    const hashes: Array<{ filename: string; sha256: string; size: number }> = [];
    for (const f of plan.files) {
      const data = await readFile(f.path);
      const bytes = new Uint8Array(data);
      const sha256 = sha256Hex(bytes);
      files.push({
        filename: basename(f.path),
        kind: f.kind,
        sha256,
        data: bytes,
      });
      hashes.push({ filename: basename(f.path), sha256, size: bytes.byteLength });
    }

    const { created, completed } = await client.uploadRelease(org, app, {
      version: plan.version,
      platform: plan.platform,
      runtime: plan.runtime,
      channel: plan.channel,
      files,
    });

    progress.onStage?.('complete');
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`draft ${created.id} accepted — ${completed.complete ? 'all artifacts stored' : 'storage verification pending'}`);
      for (const h of hashes) {
        sink(`  ${h.filename}  ${h.size} bytes  sha256:${h.sha256}`);
      }
    }

    const doPublish = await publish.confirm(created.id, plan.version);
    let release: Release;
    if (doPublish) {
      progress.onStage?.('publish');
      release = await client.publish(created.id);
      if (!printOpts.json) {
        const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
        sink(`published ${plan.version} to channel ${plan.channel}`);
      }
    } else {
      release = completed.release;
      if (!printOpts.json) {
        const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
        sink(`left as draft ${created.id} — publish later with 'flota releases publish ${created.id}'`);
      }
    }
    if (printOpts.json) {
      printJson({ release: created, completed, published: doPublish, final: release }, printOpts);
    }
    return { release, published: doPublish };
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runPublish(
  client: FlotaClient,
  id: string,
  printOpts: PrintOptions,
): Promise<Release> {
  try {
    const release = await client.publish(id);
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`published release ${id} (channel ${release.release_channel})`);
    }
    return release;
  } catch (err) {
    throw toCliError(err);
  }
}

// --- watch ---

/** Statuses that end a watch; only `draft` keeps polling. */
const TERMINAL_STATUSES: ReadonlySet<Release['status']> = new Set([
  'published',
  'superseded',
  'rolled_back',
  'deleted',
]);

/** Pure: clamp a poll interval to the 500ms floor (--interval min). */
export function clampIntervalMs(ms: number): number {
  return Math.max(500, ms);
}

export interface WatchOptions extends PrintOptions {
  /** Milliseconds between polls (clamped to a 500ms floor). */
  intervalMs: number;
  /** Milliseconds before giving up with a non-zero exit. */
  timeoutMs: number;
  /** Injectable delay for tests; defaults to a real setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock for tests; defaults to Date.now. */
  now?: () => number;
}

/**
 * Poll a release until its status is terminal, printing each status change.
 * --json suppresses the transition lines and emits exactly one final object;
 * the timeout fires only after a non-terminal poll, so an already-terminal
 * release exits 0 on the first poll.
 */
export async function runReleaseWatch(
  client: FlotaClient,
  id: string,
  opts: WatchOptions,
): Promise<Release> {
  const sink = opts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  try {
    const start = now();
    let last: Release['status'] | null = null;
    for (;;) {
      const { release } = await client.getRelease(id);
      if (release.status !== last) {
        last = release.status;
        if (!opts.json) {
          sink(`release ${id} (v${release.version}) status: ${release.status}`);
        }
      }
      if (TERMINAL_STATUSES.has(release.status)) {
        if (opts.json) printJson(release, opts);
        return release;
      }
      if (now() - start >= opts.timeoutMs) {
        throw new CliError(
          `watch timed out after ${opts.timeoutMs}ms — release ${id} is still '${release.status}'`,
          1,
        );
      }
      await sleep(opts.intervalMs);
    }
  } catch (err) {
    throw toCliError(err);
  }
}

// --- promote ---

export interface PromoteResult {
  promoted: boolean;
  release: Release | null;
}

/**
 * Promote a release to a later environment (staging → beta → production).
 * The SDK's promoteRelease posts to the server's org/app-scoped route; the
 * server is authoritative on legality (CanPromote) — the client-side guard
 * below only refuses early with a better message, mirroring the same rule.
 */
export async function runReleasePromote(
  client: FlotaClient,
  org: string,
  app: string,
  id: string,
  toEnv: string,
  printOpts: PrintOptions,
): Promise<PromoteResult> {
  try {
    if (!isEnvironment(toEnv)) {
      throw new CliError(`--to must be one of: ${ENVIRONMENTS.join(', ')}`, 1);
    }
    const { release } = await client.getRelease(id);
    const from = release.release_channel;
    if (isEnvironment(from) && !canPromoteTo(from, toEnv)) {
      throw new CliError(
        from === toEnv
          ? `release ${id} is already on ${from} — nothing to promote`
          : `cannot promote backward (${from} → ${toEnv}) — use 'flota releases rollback' to move backward`,
        1,
      );
    }
    const promoted = await client.promoteRelease(org, app, id, toEnv);
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(
        `promoted ${release.version} (${id}) → ${toEnv} as ${promoted.id}` +
          (promoted.promoted_from_release_id ? ` (promoted from ${promoted.promoted_from_release_id})` : ''),
      );
    } else {
      printJson(promoted, printOpts);
    }
    return { promoted: true, release: promoted };
  } catch (err) {
    throw toCliError(err);
  }
}

// --- rollback ---

export interface RollbackConfirm {
  confirm: (releaseId: string, version: string, channel: string) => Promise<boolean>;
}

/**
 * Roll a release back with an explicit confirmation guard: rollback is
 * user-visible immediately and must never run from a stray keystroke.
 */
export interface RollbackResult {
  rolled: boolean;
  release: Release | null;
}

export async function runRollback(
  client: FlotaClient,
  id: string,
  confirm: RollbackConfirm,
  printOpts: PrintOptions,
): Promise<RollbackResult> {
  try {
    const { release } = await client.getRelease(id);
    const ok = await confirm.confirm(id, release.version, release.release_channel);
    if (!ok) {
      // A deliberate no is a clean outcome, not an error.
      return { rolled: false, release: null };
    }
    const rolled = await client.rollback(id);
    if (!printOpts.json) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`rolled back ${release.version} — channel ${rolled.release_channel} re-pointed to the prior release`);
    } else {
      printJson(rolled, printOpts);
    }
    return { rolled: true, release: rolled };
  } catch (err) {
    throw toCliError(err);
  }
}

// --- channels ---

/**
 * Assign a release to a channel. The server has no direct channel re-point
 * endpoint: publish/rollback move the pointer (release_handlers.go). The
 * CLI surfaces that honestly: assigning a draft publishes it; assigning a
 * published release means rolling back to it from the current target.
 */
export async function runChannelAssign(
  client: FlotaClient,
  org: string,
  app: string,
  channel: string,
  releaseId: string,
  confirm: RollbackConfirm,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    const releases = await client.listReleases(org, app);
    const target = releases.find((r) => r.id === releaseId);
    if (!target) {
      throw new Error(`release ${releaseId} is not in ${org}/${app}'s history`);
    }
    const current = releases.find(
      (r) => r.release_channel === channel && r.status === 'published',
    );
    if (current && current.id === releaseId) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`channel ${channel} already targets ${releaseId}`);
      return;
    }
    const ok = await confirm.confirm(releaseId, target.version, channel);
    if (!ok) {
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink('assign cancelled — channel unchanged');
      return;
    }
    if (target.status === 'draft') {
      const published = await client.publish(releaseId);
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(`published ${target.version}; channel ${channel} now targets ${published.id}`);
      return;
    }
    // Published/superseded target: rollback the current published release;
    // the server re-points to the prior published one, which is the target
    // only when it is directly adjacent. Say exactly what happened instead
    // of guessing.
    if (current) {
      const rolled = await client.rollback(current.id);
      const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
      sink(
        rolled.id === releaseId
          ? `channel ${channel} rolled back to ${target.version} (${rolled.id})`
          : `rollback landed on ${rolled.id}, not ${releaseId} — verify with 'flota releases list --org ${org}'`,
      );
      return;
    }
    throw new Error(`no published release currently targets channel ${channel} — publish onto it instead`);
  } catch (err) {
    throw toCliError(err);
  }
}

export async function runChannelList(
  client: FlotaClient,
  org: string,
  app: string,
  opts: ListOptions,
): Promise<void> {
  try {
    const channels = await client.listChannels(org, app);
    if (opts.json) {
      printJson(channels, opts);
      return;
    }
    printTable(['NAME', 'TARGET RELEASE', 'ROLLOUT %'], channelRows(channels), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}

// --- rollout ---

/**
 * Set a channel's staged-rollout percentage. The server buckets devices and
 * serves out-of-cohort devices the channel's previous servable release; the
 * CLI only relays the number and reports the resulting state.
 */
export async function runChannelRollout(
  client: FlotaClient,
  org: string,
  app: string,
  channel: string,
  percent: number,
  printOpts: PrintOptions,
): Promise<void> {
  try {
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
      throw new Error(`--percent must be an integer between 0 and 100, got ${percent}`);
    }
    const updated = await client.updateChannelRollout(org, app, channel, percent);
    const sink = printOpts.out ?? ((text: string) => process.stdout.write(`${text}\n`));
    if (printOpts.json) {
      printJson(updated, printOpts);
      return;
    }
    const state =
      percent === 0
        ? 'dark launch — the pointer is set but no device resolves it'
        : percent === 100
          ? 'full rollout — every device resolves the target'
          : `partial — in-cohort devices get the target, the rest keep the previous release`;
    sink(`rollout for ${channel} set to ${percent}% — ${state}`);
  } catch (err) {
    throw toCliError(err);
  }
}

/** Read a file's size without loading it — used by the interactive picker. */
export async function fileSize(filePath: string): Promise<number> {
  try {
    const s = await stat(filePath);
    return s.size;
  } catch (err) {
    throw toCliError(err);
  }
}
