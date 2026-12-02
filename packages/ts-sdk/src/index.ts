/**
 * @flota/sdk — FLOTA TypeScript SDK for Re.Pack pure-runtime Module Federation.
 * Zero runtime dependencies; fetch-based HTTP; strict types shared with the CLI.
 */

export * from './types.js';
export {
  ApiError,
  buildUrl,
  errorMessage,
  HttpClient,
  parseJsonBody,
  type FetchLike,
  type FlotaAuth,
  type RequestOptions,
} from './http.js';
export {
  FlotaClient,
  matchUpload,
  uploadArtifact,
  uploadByteLength,
  type FlotaClientOptions,
  type UploadData,
  type UploadFile,
} from './client.js';
export {
  APP_KEY_HEADER,
  DeviceClient,
  OfflineError,
  sha256Hex,
  verifyBundleIntegrity,
  type DeviceClientOptions,
} from './device.js';
export {
  AnalyticsReporter,
  newEventId,
  toWireEvent,
  type ReporterOptions,
} from './analytics.js';
export {
  createScriptResolver,
  isContainerScript,
  type ResolverOptions,
  type ScriptRequest,
  type ScriptResolution,
  type ScriptResolver,
} from './repack.js';
export { createFlota, type FlotaOptions, type FlotaRuntime } from './flota.js';
