import { api } from '../index';
import type { AggRow, AnalyticsMetric, App, Channel, DeviceList } from '../types';

export interface CreateAppInput {
  name: string;
  slug?: string;
  kind: App['kind'];
  bundle_id?: string;
  min_host_version?: string;
}

export interface AnalyticsQuery {
  metric: AnalyticsMetric;
  from?: string;
  to?: string;
  groupBy?: 'hour' | 'day';
  by?: 'release' | 'platform' | 'version';
  // Restrict to events attributed to releases on this channel (environment).
  channel?: string;
}

export interface UpdateAppInput {
  name?: string;
  bundle_id?: string;
  min_host_version?: string;
  // Size budget in bytes; null clears the budget.
  size_budget_bytes?: number | null;
}

export const appService = {
  list: (org: string): Promise<App[]> => api.get<App[]>(`/orgs/${org}/apps`).then((r) => r.data),
  get: (org: string, app: string): Promise<App> => api.get<App>(`/orgs/${org}/apps/${app}`).then((r) => r.data),
  create: (org: string, input: CreateAppInput): Promise<App> => api.post<App>(`/orgs/${org}/apps`, input).then((r) => r.data),
  update: (org: string, app: string, patch: UpdateAppInput): Promise<App> =>
    api.patch<App>(`/orgs/${org}/apps/${app}`, patch).then((r) => r.data),
  delete: (org: string, app: string): Promise<void> => api.delete(`/orgs/${org}/apps/${app}`).then(() => undefined),
  mintDeviceKey: (org: string, app: string): Promise<{ key: string; app_id: string }> =>
    api.post<{ key: string; app_id: string }>(`/orgs/${org}/apps/${app}/device-key`).then((r) => r.data),

  listChannels: (org: string, app: string): Promise<Channel[]> => api.get<Channel[]>(`/orgs/${org}/apps/${app}/channels`).then((r) => r.data),
  createChannel: (org: string, app: string, name: string): Promise<Channel> =>
    api.post<Channel>(`/orgs/${org}/apps/${app}/channels`, { name }).then((r) => r.data),
  updateChannelRollout: (org: string, app: string, channel: string, rolloutPercentage: number): Promise<Channel> =>
    api.patch<Channel>(`/orgs/${org}/apps/${app}/channels/${channel}`, { rollout_percentage: rolloutPercentage }).then((r) => r.data),

  // Device inventory (paginated). limit default 50, max 200.
  listDevices: (org: string, app: string, limit = 50, offset = 0): Promise<DeviceList> =>
    api.get<DeviceList>(`/orgs/${org}/apps/${app}/devices`, { params: { limit, offset } }).then((r) => r.data),

  analytics: (org: string, app: string, query: AnalyticsQuery): Promise<AggRow[]> =>
    api.get<AggRow[]>(`/orgs/${org}/apps/${app}/analytics`, { params: query }).then((r) => r.data),
};
