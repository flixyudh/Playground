import { api } from '../index';
import type { ChannelTargetEvent, OrgChannel } from '../types';

// Channel history (D1 endpoint): every recorded pointer event for the
// channel, newest first, with release version and actor joined in.
export const channelService = {
  history: (org: string, app: string, channel: string): Promise<ChannelTargetEvent[]> =>
    api.get<ChannelTargetEvent[]>(`/orgs/${org}/apps/${app}/channels/${channel}/history`).then((r) => r.data),

  // Org-wide listing for the top-level Channels page: every channel across
  // the org's apps, each row carrying its owning app and target version.
  listByOrg: (org: string): Promise<OrgChannel[]> =>
    api.get<OrgChannel[]>(`/orgs/${org}/channels`).then((r) => r.data),
};
