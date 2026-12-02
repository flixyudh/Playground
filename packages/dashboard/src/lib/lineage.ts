// Promote-chain reconstruction for the lineage strip: walks
// promoted_from_release_id client-side over the app's release list (the
// server records the pointer on each promote; the chain itself lives only
// in release rows).
import type { Release } from '../api/types';

export interface LineageNode {
  release: Release;
  // True only on the oldest node of the chain: its promoted_from_release_id
  // points at a release missing from the list (deleted, or outside the
  // client's data) — the strip renders a "chain truncated" note after it.
  truncated: boolean;
}

// Pure: oldest ancestor first, the promoted release itself last. Returns
// null when the release has no provenance — the caller renders no strip.
// A promoted_from cycle (never legal, defensive) truncates like a missing
// node instead of looping.
export function buildLineage(releases: Release[], release: Release): LineageNode[] | null {
  const byId = new Map(releases.map((r) => [r.id, r]));
  const nodes: LineageNode[] = [{ release, truncated: false }];
  const seen = new Set([release.id]);

  let current = release;
  while (current.promoted_from_release_id) {
    const parent = seen.has(current.promoted_from_release_id) ? undefined : byId.get(current.promoted_from_release_id);
    if (!parent) {
      nodes[0]!.truncated = true;
      break;
    }
    seen.add(parent.id);
    nodes.unshift({ release: parent, truncated: false });
    current = parent;
  }

  // Null only when there is nothing to show: no provenance at all. A
  // release whose parent is missing still returns its one-node chain with
  // truncated: true, so the strip can show the "chain truncated" note.
  return nodes.length > 1 || nodes[0]!.truncated ? nodes : null;
}
