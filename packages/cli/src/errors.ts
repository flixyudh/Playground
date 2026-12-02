/**
 * Map SDK ApiError statuses to human messages and process exit codes.
 * The server's error bodies are {\"error\": string} (respond.go, PR #1).
 */

import { ApiError } from '@flota/sdk';

export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

/** Pure: translate an API status + body into an actionable message. */
export function describeApiError(status: number, serverMessage: string): string {
  switch (status) {
    case 401:
      return `Not signed in (${serverMessage}). Run 'flota login' first.`;
    case 403:
      return `Not allowed (${serverMessage}). Ask an org admin for the role this action needs.`;
    case 404:
      return `Not found (${serverMessage}). Check the org/app slug and that you are a member.`;
    case 409:
      return `Conflict (${serverMessage}). The resource is in a state that forbids this — see the command's context.`;
    default:
      return `Request failed: ${status} — ${serverMessage}`;
  }
}

/** Convert any thrown value into a CliError with a message worth printing. */
export function toCliError(err: unknown): CliError {
  if (err instanceof CliError) return err;
  if (err instanceof ApiError) {
    const msg = describeApiError(err.status, err.message);
    return new CliError(msg, err.status === 401 ? 2 : 1);
  }
  if (err instanceof Error) return new CliError(err.message);
  return new CliError(String(err));
}
