// Mirror of the server's environment model (domain.Environments): three
// reserved channel namespaces per app, promoted in this fixed order.
import type { Channel, Release } from '../api/types';

export const ENVIRONMENTS = ['staging', 'beta', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export function isEnvironment(name: string): name is Environment {
  return (ENVIRONMENTS as readonly string[]).includes(name);
}

// Later environments a release may promote to — empty for the last
// environment or a non-environment (custom) channel, mirroring CanPromote.
export function laterEnvironments(channel: string): Environment[] {
  const idx = ENVIRONMENTS.indexOf(channel as Environment);
  if (idx === -1) return [];
  return ENVIRONMENTS.slice(idx + 1);
}

export interface ChannelGroup {
  // The reserved environment these channels belong to, or null for custom.
  environment: Environment | null;
  channels: Channel[];
}

// Channels page grouping: one group per environment in promote order, then
// whatever custom channels exist.
export function groupChannelsByEnvironment(channels: Channel[]): ChannelGroup[] {
  const envGroups: ChannelGroup[] = ENVIRONMENTS.map((environment) => ({ environment, channels: [] }));
  const custom: ChannelGroup = { environment: null, channels: [] };
  for (const channel of channels) {
    const group = envGroups.find((g) => g.environment === channel.name) ?? custom;
    group.channels.push(channel);
  }
  return [...envGroups, custom].filter((g) => g.channels.length > 0 || g.environment != null);
}

// The release a promoted row inherited its artifacts from, resolved against
// the app's full release list (provenance display).
export function promotedFromVersion(releases: Release[], release: Release): string | null {
  if (!release.promoted_from_release_id) return null;
  return releases.find((r) => r.id === release.promoted_from_release_id)?.version ?? null;
}
