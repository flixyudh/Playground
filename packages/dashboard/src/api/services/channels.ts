import { api } from '../index';
import type { ChannelTargetEvent } from '../types';

// Channel history (D1 endpoint): every recorded pointer event for the
// channel, newest first, with release version and actor joined in.
export const channelService = {
  history: (org: string, app: string, channel: string): Promise<ChannelTargetEvent[]> =>
    api.get<ChannelTargetEvent[]>(`/orgs/${org}/apps/${app}/channels/${channel}/history`).then((r) => r.data),
};
