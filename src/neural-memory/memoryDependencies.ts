import type { NeuralPersonaEdge, NeuralPersonaNode } from '../character-graph/neural-persona';
import { memoryCheckedAt, type MemoryLedger } from './memoryLedger';
import type { MemoryStatus } from './memoryLifecycle';

// Memory lifecycle step 4 (2026-12-01, learned from Lingshu: a conclusion depends on its premises).
// A growth (她从经历里得出的喜好/看法/小习惯) rests on the memories that 'supports' it. When those
// premises change afterwards — the user corrected one, or most of them are now contested,
// outdated or fading — the conclusion is no longer as sure: it is flagged for the user to look at
// and counts less when she recalls it. Nothing is changed or deleted automatically.

export interface GrowthBasis {
  /** Memories it grew from that still exist. */
  total: number;
  /** Of those, corrected by the user after the growth was made: what they said back then. */
  changed: Array<{ nodeId: string; from: string }>;
  /** Of those, contested / past plan / old update / fading now. */
  weak: number;
  /** Of those, learned online (12-08): a conclusion drawn mostly from the web is as unsure as its sources. */
  fromWeb: number;
}

export type GrowthBasisVerdict = 'none' | 'changed' | 'weak' | 'ok';

/** The memories a node rests on ('supports' edges into it). */
export function supportingMemoryIds(edges: NeuralPersonaEdge[], nodeId: string, alive: (nodeId: string) => boolean) {
  return [...new Set(edges.filter((edge) => edge.targetNodeId === nodeId && edge.relationType === 'supports').map((edge) => edge.sourceNodeId))].filter(alive);
}

export function growthBasis(input: {
  growth: Pick<NeuralPersonaNode, 'createdAt' | 'nodeId'>;
  edges: NeuralPersonaEdge[];
  alive: (nodeId: string) => boolean;
  ledger: MemoryLedger;
  statusOf: (nodeId: string) => MemoryStatus | null;
}): GrowthBasis {
  const ids = supportingMemoryIds(input.edges, input.growth.nodeId, input.alive);
  // After the user said the growth is still right (记忆体检), only changes since then count.
  const checkedAt = memoryCheckedAt(input.ledger[input.growth.nodeId]);
  const since = Math.max(input.growth.createdAt, checkedAt);
  const changed = ids.flatMap((nodeId) => {
    const corrections = input.ledger[nodeId]?.events.filter((event): event is Extract<typeof event, { kind: 'corrected' }> => event.kind === 'corrected' && event.at > since) ?? [];
    // What it said when the growth was drawn from it: the first correction since.
    return corrections.length ? [{ from: corrections[0].from, nodeId }] : [];
  });
  const weak = checkedAt ? 0 : ids.filter((nodeId) => {
    const status = input.statusOf(nodeId);
    return Boolean(status && (status.contested || status.pastPlanDay || status.oldUpdateSince || status.fadedDays !== undefined));
  }).length;
  const fromWeb = ids.filter((nodeId) => input.statusOf(nodeId)?.fromWeb).length;
  return { changed, fromWeb, total: ids.length, weak };
}

/** none = all premises gone (the 12-01 flag); changed = one was corrected since; weak = half or more shaky. */
export function growthBasisVerdict(basis: GrowthBasis): GrowthBasisVerdict {
  if (!basis.total) return 'none';
  if (basis.changed.length) return 'changed';
  return basis.weak * 2 >= basis.total ? 'weak' : 'ok';
}

/** Recall weight for a conclusion whose premises moved (premises gone entirely: the user decides, no discount). */
export const SHAKY_BASIS_WEIGHT = 0.85;
