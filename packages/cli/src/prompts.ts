/**
 * Interactive flows on the `prompts` package: login credentials (password
 * masked), the upload picker, and the confirmations publish/rollback/assign
 * must never run without. Every prompt takes an injectable ask function so
 * tests drive the flows without a TTY.
 */

import prompts from 'prompts';
import { basename } from 'node:path';
import { stat } from 'node:fs/promises';
import { loadConfig } from './config.js';

/** The one function all flows go through — swap it in tests. */
export type Ask = <T = unknown>(prompt: prompts.PromptObject | prompts.PromptObject[]) => Promise<T>;

export const ask: Ask = (prompt) =>
  prompts(prompt, { onCancel: () => { throw new Error('cancelled'); } }) as Promise<never>;

export async function promptCredentials(): Promise<{ email: string; password: string; serverUrl: string }> {
  const config = await loadConfig();
  const answers = (await prompts([
    { type: 'text', name: 'serverUrl', message: 'Server URL', initial: config.serverUrl },
    { type: 'text', name: 'email', message: 'Email' },
    { type: 'password', name: 'password', message: 'Password' },
  ])) as { email: string; password: string; serverUrl: string };
  if (!answers.email || !answers.password) {
    throw new Error('cancelled');
  }
  return answers;
}

export interface PickedFile {
  path: string;
  kind: 'manifest' | 'container' | 'chunk' | 'asset';
}

/** Guess the artifact kind from the filename (pure). */
export function guessKind(filename: string): PickedFile['kind'] {
  if (filename.endsWith('mf-manifest.json') || filename.endsWith('manifest.json')) return 'manifest';
  if (filename.endsWith('.container') || filename.endsWith('.bundle')) return 'container';
  if (filename.endsWith('.chunk')) return 'chunk';
  return 'asset';
}

const UPLOAD_HEAD_FIELDS = ['version', 'platform', 'runtime', 'channel'] as const;

export interface UploadFlags {
  version?: string;
  platform?: string;
  runtime?: string;
  channel?: string;
  files?: string;
}

export interface UploadPlan {
  version: string;
  platform: 'ios' | 'android';
  runtime: 'jsc' | 'hermes';
  channel: string;
  files: PickedFile[];
}

/** Pure: split a comma-separated file list into trimmed paths. */
export function splitFileList(raw: string): string[] {
  return raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

/**
 * Upload plan from flags when fully given (scripts), or the interactive
 * picker on a TTY. Flags win over prompts; missing files fail fast before
 * any draft is created.
 */
export async function buildUploadPlan(flags: UploadFlags): Promise<UploadPlan> {
  if (flags.version && flags.platform && flags.runtime && flags.files) {
    if (flags.platform !== 'ios' && flags.platform !== 'android') {
      throw new Error(`--platform must be ios or android, got '${flags.platform}'`);
    }
    if (flags.runtime !== 'hermes' && flags.runtime !== 'jsc') {
      throw new Error(`--runtime must be hermes or jsc, got '${flags.runtime}'`);
    }
    const paths = splitFileList(flags.files);
    if (paths.length === 0) throw new Error('--files must name at least one file');
    const files = await Promise.all(
      paths.map(async (p) => {
        await stat(p); // surface a missing file before any draft is created
        return { path: p, kind: guessKind(basename(p)) };
      }),
    );
    return {
      version: flags.version,
      platform: flags.platform,
      runtime: flags.runtime,
      channel: flags.channel ?? 'production',
      files,
    };
  }
  return promptUploadPlan();
}

/** Interactive upload picker: version, platform, runtime, channel, files. */
export async function promptUploadPlan(): Promise<UploadPlan> {
  const head = await ask<Record<(typeof UPLOAD_HEAD_FIELDS)[number], string>>([
    { type: 'text', name: 'version', message: 'Release version (semver)' },
    { type: 'select', name: 'platform', message: 'Platform', choices: [
      { title: 'iOS', value: 'ios' },
      { title: 'Android', value: 'android' },
    ] },
    { type: 'select', name: 'runtime', message: 'Runtime', choices: [
      { title: 'Hermes', value: 'hermes' },
      { title: 'JSC', value: 'jsc' },
    ] },
    { type: 'text', name: 'channel', message: 'Channel', initial: 'production' },
  ]);
  if (!head || !head.version) throw new Error('cancelled');
  const filesRaw = await ask<{ files: string }>({
    type: 'text',
    name: 'files',
    message: 'Files to upload (comma-separated paths)',
  });
  const files = await Promise.all(
    (filesRaw.files ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p !== '')
      .map(async (p) => {
        await stat(p); // surface a missing file before any draft is created
        return { path: p, kind: guessKind(basename(p)) };
      }),
  );
  if (files.length === 0) throw new Error('at least one file is required');
  return {
    version: head.version,
    platform: head.platform as 'ios' | 'android',
    runtime: head.runtime as 'jsc' | 'hermes',
    channel: head.channel || 'production',
    files,
  };
}

/** Confirmation prompt used by publish, rollback, and channel assign. */
export async function confirm(message: string): Promise<boolean> {
  const res = await ask<{ value: boolean }>({
    type: 'confirm',
    name: 'value',
    message,
    initial: false,
  });
  return res.value === true;
}
