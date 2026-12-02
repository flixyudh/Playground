import axios, { type AxiosProgressEvent } from 'axios';
import { api } from '../index';
import type { ArtifactKind, Release, ReleaseCreated, ReleaseWithArtifacts } from '../types';

export interface ArtifactInput {
  filename: string;
  kind: ArtifactKind;
  sha256?: string;
  size_bytes?: number;
}

export interface CreateReleaseInput {
  version: string;
  platform: Release['platform'];
  runtime: Release['runtime'];
  channel?: string;
  artifacts: ArtifactInput[];
}

export const releaseService = {
  list: (org: string, app: string): Promise<Release[]> => api.get<Release[]>(`/orgs/${org}/apps/${app}/releases`).then((r) => r.data),
  // Creates the draft and returns presigned PUT urls for every artifact.
  create: (org: string, app: string, input: CreateReleaseInput): Promise<ReleaseCreated> =>
    api.post<ReleaseCreated>(`/orgs/${org}/apps/${app}/releases`, input).then((r) => r.data),
  get: (id: string): Promise<ReleaseWithArtifacts> => api.get<ReleaseWithArtifacts>(`/releases/${id}`).then((r) => r.data),
  completeUpload: (id: string): Promise<void> => api.post(`/releases/${id}/complete-upload`).then(() => undefined),
  publish: (id: string): Promise<Release> => api.post<Release>(`/releases/${id}/publish`).then((r) => r.data),
  rollback: (id: string): Promise<Release> => api.post<Release>(`/releases/${id}/rollback`).then((r) => r.data),
  // Promote to a later environment: new release row in the target channel
  // sharing the source artifacts, promoted_from_release_id recorded.
  promote: (org: string, app: string, id: string, to: string): Promise<Release> =>
    api.post<Release>(`/orgs/${org}/apps/${app}/releases/${id}/promote`, { to }).then((r) => r.data),
  delete: (id: string): Promise<void> => api.delete(`/releases/${id}`).then(() => undefined),
};

// PUT each artifact straight to RustFS via its presigned URL — bundle bytes
// never go through the Go API. onProgress reports 0..1 per file.
export async function uploadArtifact(uploadUrl: string, file: File, onProgress?: (fraction: number) => void): Promise<void> {
  // Bare axios, not the shared `api` client: presigned URLs carry their own
  // authorization, and RustFS's CORS preflight rejects credentialed requests
  // (no Access-Control-Allow-Credentials) — cookies must not leave for the
  // object store anyway.
  await axios.put(uploadUrl, file, {
    headers: { 'Content-Type': 'application/octet-stream' },
    onUploadProgress: (e: AxiosProgressEvent) => {
      if (onProgress && e.total) onProgress(e.loaded / e.total);
    },
  });
}
