// The living brain (2026-12-01, agreed with the user on 11-30, borrowed from fruit-fly brain
// models — docs/neural-system-status-20261021.md §4). Until now recall was computed fresh every
// turn and forgotten: a follow-up like "那后来呢" names nothing, so nothing came up.
//
// Two things now carry over between turns, kept beside her graph (never in it, so her memories'
// content and the graph's history are never touched, and clearing this resets her to before):
//
// - Charge (leaky integrate): a memory that comes up gets charge; it leaks with a half-life of a
//   few hours. Warm memories become starting points for the next recall — fully when the new
//   message names nothing, at half strength when it clearly points somewhere else, so an old topic
//   does not crowd a new one.
// - Learned links (Hebb, "fire together, wire together"): memories that come up in the same turn
//   strengthen a link between them; unused links leak over days. A learned link joins the
//   spreading of activation once it is strong enough (two or more times together).
//
// Pure functions; the store (neuralActivityStore.ts) keeps the state per character.

import {
  isNeuralPersonaAnchorNode,
  isNeuralPersonaStructuralNode,
  NEURAL_PERSONA_SCHEMA_VERSION,
  buildNeuralContextContribution,
  canReadNeuralPersonaNode,
  createNeuralPersonaTagIndex,
  retrieveNeuralPersonaCandidates,
  type NeuralPersonaCandidate,
  type NeuralPersonaConfig,
  type NeuralPersonaContextInput,
  type NeuralPersonaEdge,
  type ReadonlyNeuralPersonaGraphStore,
} from '../character-graph/neural-persona';
import { singleCharExpansions, synonymExpansions } from './synonyms';

const HOUR_MS = 3_600_000;

export const LIVING_BRAIN = {
  /** A recalled memory's warmth halves in this time. */
  chargeHalfLifeMs: 3 * HOUR_MS,
  chargePerRecall: 1,
  maxCharge: 2,
  /** Warmth below this is ignored (and forgotten). */
  minCharge: 0.2,
  /** Seed score of a warm memory: factor × charge, capped. */
  warmSeedFactor: 0.35,
  maxWarmSeed: 0.6,
  /** When the message itself names memories, warm ones count this much (0.5 let old topics crowd new ones; bench 12-01). */
  warmWhenFocused: 0.1,
  /** Warm seeds must pass the same bar as keyword seeds (candidateThreshold). */
  minWarmSeed: 0.2,
  /** Only this many of the strongest recalls get warmer and wire together. */
  noteTop: 3,
  /** Hebb: each time together, a link moves this share of the way to 1. */
  hebbRate: 0.3,
  /** A learned link halves in this time when not used. */
  linkHalfLifeMs: 7 * 24 * HOUR_MS,
  /** A learned link takes part in spreading from this weight (≈ twice together). */
  learnedLinkMin: 0.45,
  minLink: 0.05,
  /**
   * Across turns (12-01): memories the user brings up themselves in two turns in a row wire
   * together at this share of hebbRate. Half a step, so only pairs that come up together again and
   * again (咖啡 → 失眠 in many talks) cross learnedLinkMin; a one-off pair fades first.
   */
  sequenceRate: 0.5,
  /** Turns further apart than this are not "in a row". */
  sequenceGapMs: 10 * 60_000,
  /** Two memories the user names in one message: strong evidence they belong together, learned at once (≥ learnedLinkMin). */
  namedTogetherRate: 0.5,
  /** A memory found through a same-meaning word (synonyms.ts) counts this share of its score. */
  synonymWeight: 0.85,
  /**
   * A memory the user named last turn (≤ justSaidMs ago) stays in the talk at this seed, just over
   * minWarmSeed: enough to come up beside a new mention, too weak to crowd out what is named now;
   * gone two turns after a topic switch (bench 12-01: raising warmWhenFocused instead made old topics linger).
   */
  justSaidSeed: 0.22,
  justSaidMs: 5 * 60_000,
} as const;

export interface NeuralActivityState {
  /** nodeId → charge at time `at`. */
  charges: Record<string, { charge: number; at: number }>;
  /** "a|b" (sorted ids) → learned weight at time `at`, times together. */
  links: Record<string, { weight: number; at: number; count: number }>;
  /** What the user brought up directly last turn (for wiring across turns). */
  lastDirect?: { ids: string[]; at: number; tagged?: string[] };
  /** When the last turn was noted (so "just said" means the turn right before, not an older one). */
  lastTurnAt?: number;
}

export function emptyNeuralActivity(): NeuralActivityState {
  return { charges: {}, links: {} };
}

const decay = (value: number, at: number, now: number, halfLife: number) => value * 0.5 ** (Math.max(0, now - at) / halfLife);
export const pairKey = (left: string, right: string) => (left < right ? `${left}|${right}` : `${right}|${left}`);

export function chargeOf(state: NeuralActivityState, nodeId: string, now: number) {
  const entry = state.charges[nodeId];
  return entry ? decay(entry.charge, entry.at, now, LIVING_BRAIN.chargeHalfLifeMs) : 0;
}

export function learnedWeight(state: NeuralActivityState, key: string, now: number) {
  const entry = state.links[key];
  return entry ? decay(entry.weight, entry.at, now, LIVING_BRAIN.linkHalfLifeMs) : 0;
}

/** Warm memories now, warmest first (for the 3D brain). */
export function warmMemories(state: NeuralActivityState, now: number) {
  return Object.keys(state.charges)
    .map((nodeId) => ({ charge: chargeOf(state, nodeId, now), nodeId }))
    .filter((item) => item.charge >= LIVING_BRAIN.minCharge)
    .sort((left, right) => right.charge - left.charge);
}

/** After a recall: the memories that came up get charge, and every pair of them a stronger link. */
export function noteNeuralRecall(state: NeuralActivityState, selectedNodeIds: string[], now: number, direct?: DirectRecalls): NeuralActivityState {
  const directNodeIds = direct?.ids;
  const ids = [...new Set(selectedNodeIds)];
  const charges: NeuralActivityState['charges'] = {};
  for (const [nodeId] of Object.entries(state.charges)) {
    const charge = chargeOf(state, nodeId, now);
    if (charge >= LIVING_BRAIN.minCharge / 4) charges[nodeId] = { at: now, charge };
  }
  for (const nodeId of ids) {
    const charge = Math.min(LIVING_BRAIN.maxCharge, (charges[nodeId]?.charge ?? 0) + LIVING_BRAIN.chargePerRecall);
    charges[nodeId] = { at: now, charge };
  }
  const links: NeuralActivityState['links'] = {};
  for (const [key, entry] of Object.entries(state.links)) {
    const weight = learnedWeight(state, key, now);
    if (weight >= LIVING_BRAIN.minLink) links[key] = { at: now, count: entry.count, weight };
  }
  const named = new Set(direct?.tagged ?? []);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const key = pairKey(ids[i], ids[j]);
      const current = links[key];
      // Both named by their own topic tag in the user's message ("加班的时候胃疼又犯了"): one time is
      // enough. A shared common word ("周末") is not naming — those pairs still need repeats.
      const rate = named.has(ids[i]) && named.has(ids[j]) ? LIVING_BRAIN.namedTogetherRate : LIVING_BRAIN.hebbRate;
      const weight = (current?.weight ?? 0) + rate * (1 - (current?.weight ?? 0));
      links[key] = { at: now, count: (current?.count ?? 0) + 1, weight };
    }
  }
  // Across turns: last turn's direct mentions with this turn's (each pair once, not with itself).
  const mentioned = [...new Set(directNodeIds ?? [])];
  const previous = state.lastDirect && now - state.lastDirect.at <= LIVING_BRAIN.sequenceGapMs ? state.lastDirect.ids : [];
  const sameTurn = new Set(ids);
  const seen = new Set<string>();
  for (const before of previous) {
    for (const after of mentioned) {
      const key = pairKey(before, after);
      if (before === after || seen.has(key) || (sameTurn.has(before) && sameTurn.has(after))) continue;
      seen.add(key);
      const current = links[key];
      const weight = (current?.weight ?? 0) + LIVING_BRAIN.hebbRate * LIVING_BRAIN.sequenceRate * (1 - (current?.weight ?? 0));
      links[key] = { at: now, count: (current?.count ?? 0) + 1, weight };
    }
  }
  const lastDirect = mentioned.length ? { at: now, ids: mentioned, tagged: [...new Set(direct?.tagged ?? [])] } : state.lastDirect;
  return lastDirect ? { charges, lastDirect, lastTurnAt: now, links } : { charges, lastTurnAt: now, links };
}

export interface DirectRecalls {
  /** Matched by the user's own words this turn (keyword / tag / meaning), strongest first. */
  ids: string[];
  /** Of those, matched by their own topic tag: really named, not just a shared common word. */
  tagged: string[];
}

export function directRecalls(result: { contribution: { influences: Array<{ intensity: number; nodeId: string; reason: string[] }> } }): DirectRecalls {
  const direct = [...result.contribution.influences]
    .filter((influence) => influence.reason.some((reason) => /keyword|tag|semantic/u.test(reason)))
    .sort((left, right) => right.intensity - left.intensity)
    .slice(0, LIVING_BRAIN.noteTop);
  return { ids: direct.map((item) => item.nodeId), tagged: direct.filter((item) => item.reason.includes('tag-match')).map((item) => item.nodeId) };
}

/** The graph as recall sees it: its own links plus the learned ones that are strong enough. */
export function storeWithLearnedLinks(store: ReadonlyNeuralPersonaGraphStore, state: NeuralActivityState, now: number): ReadonlyNeuralPersonaGraphStore {
  const own = store.listEdges();
  const linked = new Set(own.map((edge) => pairKey(edge.sourceNodeId, edge.targetNodeId)));
  const learned: NeuralPersonaEdge[] = [];
  for (const key of Object.keys(state.links)) {
    const weight = learnedWeight(state, key, now);
    if (weight < LIVING_BRAIN.learnedLinkMin || linked.has(key)) continue;
    const [left, right] = key.split('|');
    const source = store.getNode(left); const target = store.getNode(right);
    if (!source || !target) continue;
    learned.push({
      confidence: 1, createdAt: now, edgeId: `learned:${key}`, ownerRoleId: source.ownerRoleId, relationType: 'associated-with',
      schemaVersion: NEURAL_PERSONA_SCHEMA_VERSION, sourceNodeId: left, targetNodeId: right, updatedAt: now, weight: Math.min(1, weight),
    } as NeuralPersonaEdge);
  }
  if (!learned.length) return store;
  const edges = [...own, ...learned];
  const byId = new Map(edges.map((edge) => [edge.edgeId, edge]));
  return {
    getEdge: (edgeId) => byId.get(edgeId) ?? null,
    getNode: store.getNode,
    listEdges: () => edges,
    listNodes: store.listNodes,
    snapshot: () => ({ ...store.snapshot(), edges }),
  };
}

/** Starting points for recall: what the message names, plus what is still warm. */
export function seedsWithWarmth(options: {
  seeds: NeuralPersonaCandidate[];
  input: NeuralPersonaContextInput;
  now: number;
  state: NeuralActivityState;
  store: ReadonlyNeuralPersonaGraphStore;
}) {
  const focused = options.seeds.length > 0;
  const last = options.state.lastDirect;
  // Only the turn right before: after a turn that named nothing, older mentions are not "just said".
  // And only what it named by topic tag: a shared common word ("最近") is not naming it (bench 12-01).
  const justSaid = new Set(last && last.at === options.state.lastTurnAt && options.now - last.at <= LIVING_BRAIN.justSaidMs ? last.tagged ?? [] : []);
  const byId = new Map(options.seeds.map((seed) => [seed.node.nodeId, seed]));
  for (const { charge, nodeId } of warmMemories(options.state, options.now)) {
    const node = options.store.getNode(nodeId);
    if (!node || node.status === 'deleted' || isNeuralPersonaAnchorNode(node) || isNeuralPersonaStructuralNode(node)
      || !canReadNeuralPersonaNode(node, options.input)) continue;
    let warm = Math.min(LIVING_BRAIN.maxWarmSeed, LIVING_BRAIN.warmSeedFactor * charge) * (focused ? LIVING_BRAIN.warmWhenFocused : 1);
    // What the user named themselves a moment ago stays in the talk ("昨晚失眠了" → "是不是咖啡喝多了").
    const said = justSaid.has(nodeId);
    if (said) warm = Math.max(warm, LIVING_BRAIN.justSaidSeed);
    if (warm < LIVING_BRAIN.minWarmSeed) continue;
    const current = byId.get(nodeId);
    if (current && current.score.total >= warm) continue;
    byId.set(nodeId, {
      depth: 0,
      node,
      path: [nodeId],
      reason: [...(current?.reason ?? []), said ? 'just-said' : 'warm'],
      score: { ...(current?.score ?? { baseWeight: node.baseWeight, confidence: node.confidence, cooldownPenalty: 0, keywordRelevance: 0, repeatPenalty: 0, tagRelevance: 0 }), total: warm },
    });
  }
  return [...byId.values()].sort((left, right) => right.score.total - left.score.total || left.node.nodeId.localeCompare(right.node.nodeId));
}

/**
 * Which recalls to strengthen (bench 12-01: noting all five fed old topics and made nonsense
 * links): the strongest few that came up for a reason of their own — named by the message or
 * reached through a link — never ones that were only warm leftovers.
 */
export function recallToNote(result: { contribution: { influences: Array<{ intensity: number; nodeId: string; reason: string[] }> } }) {
  return [...result.contribution.influences]
    // Carried over (warm, just said) is not recalled again: cross-turn wiring already counts it.
    .filter((influence) => influence.reason.some((reason) => reason !== 'warm' && reason !== 'just-said'))
    .sort((left, right) => right.intensity - left.intensity)
    .slice(0, LIVING_BRAIN.noteTop)
    .map((influence) => influence.nodeId);
}

/** Seeds scaled by how much the lifecycle trusts each memory, strongest first again. */
function weighSeeds(seeds: NeuralPersonaCandidate[], seedWeight?: (nodeId: string) => number) {
  if (!seedWeight) return seeds;
  return seeds
    .map((seed) => {
      const weight = seedWeight(seed.node.nodeId);
      return weight === 1 ? seed : { ...seed, score: { ...seed.score, total: Math.max(0, Math.min(1, seed.score.total * weight)) } };
    })
    .sort((left, right) => right.score.total - left.score.total || left.node.nodeId.localeCompare(right.node.nodeId));
}

/**
 * The graph with each memory's confidence scaled by the lifecycle's trust (step 3): memories
 * reached by association are weighed too, since spreading multiplies by the target's confidence.
 */
export function storeWithTrust(store: ReadonlyNeuralPersonaGraphStore, weightOf?: (nodeId: string) => number): ReadonlyNeuralPersonaGraphStore {
  if (!weightOf) return store;
  const scaled = (node: ReturnType<ReadonlyNeuralPersonaGraphStore['getNode']>) => {
    if (!node) return node;
    const weight = weightOf(node.nodeId);
    return weight === 1 ? node : { ...node, confidence: Math.max(0, Math.min(1, node.confidence * weight)) };
  };
  return { ...store, getNode: (nodeId) => scaled(store.getNode(nodeId)), listNodes: () => store.listNodes().map((node) => scaled(node)!) };
}

/**
 * Keyword recall plus everyday synonyms (synonyms.ts, 12-01): the user's message is searched as
 * usual, then each same-meaning word on its own; those hits count LIVING_BRAIN.synonymWeight of
 * their score (the user did not say that exact word). A memory found both ways keeps the better.
 */
export function retrieveWithSynonyms(config: NeuralPersonaConfig, input: NeuralPersonaContextInput, store: ReadonlyNeuralPersonaGraphStore) {
  const tagIndex = createNeuralPersonaTagIndex(store);
  const best = new Map<string, NeuralPersonaCandidate>();
  for (const candidate of retrieveNeuralPersonaCandidates({ config, input, store, tagIndex })) best.set(candidate.node.nodeId, candidate);
  for (const word of synonymExpansions(input.query)) {
    for (const candidate of retrieveNeuralPersonaCandidates({ config, input: { ...input, query: word }, store, tagIndex })) {
      const total = candidate.score.total * LIVING_BRAIN.synonymWeight;
      if (total < config.candidateThreshold) continue;
      const known = best.get(candidate.node.nodeId);
      if (known && known.score.total >= total) continue;
      // Keep how the user's own words matched it too (a tag match says they really named it).
      const reason = [...new Set([...(known?.reason ?? []), ...candidate.reason, `synonym:${word}`])];
      best.set(candidate.node.nodeId, { ...candidate, reason, score: { ...candidate.score, tagRelevance: Math.max(candidate.score.tagRelevance, known?.score.tagRelevance ?? 0), total } });
    }
  }
  // One-character nouns (猫咪 → 猫): keyword search skips them, so look in the memory text directly.
  for (const char of singleCharExpansions(input.query)) {
    for (const node of store.listNodes()) {
      if (node.status === 'deleted' || isNeuralPersonaAnchorNode(node) || isNeuralPersonaStructuralNode(node) || !canReadNeuralPersonaNode(node, input)) continue;
      const text = `${node.influenceSummary} ${node.tags.map((tag) => tag.label).join(' ')}`;
      if (!text.includes(char)) continue;
      const total = (node.baseWeight * 0.25 + node.confidence * 0.2 + 0.35) * LIVING_BRAIN.synonymWeight;
      const known = best.get(node.nodeId);
      if (total < config.candidateThreshold || (known && known.score.total >= total)) continue;
      best.set(node.nodeId, {
        depth: 0, node, path: [node.nodeId],
        reason: [...new Set([...(known?.reason ?? []), 'keyword-match', `synonym:${char}`])],
        score: { baseWeight: node.baseWeight, confidence: node.confidence, cooldownPenalty: 0, keywordRelevance: 1, repeatPenalty: 0, tagRelevance: known?.score.tagRelevance ?? 0, total },
      });
    }
  }
  return [...best.values()]
    .sort((left, right) => right.score.total - left.score.total || left.node.nodeId.localeCompare(right.node.nodeId))
    .slice(0, config.maxCandidateNodes);
}

/** Recall with the brain's state: same result shape as buildNeuralContextContribution. */
export function buildLivingNeuralContext(options: {
  config: NeuralPersonaConfig;
  input: NeuralPersonaContextInput;
  now: number;
  /** Seeds already found another way (semantic retrieval); keyword retrieval otherwise. */
  seeds?: NeuralPersonaCandidate[];
  /** The memory lifecycle's trust in a memory (memoryLifecycle.ts recallWeight): 1 = plain. */
  seedWeight?: (nodeId: string) => number;
  state: NeuralActivityState;
  store: ReadonlyNeuralPersonaGraphStore;
}) {
  const store = storeWithTrust(storeWithLearnedLinks(options.store, options.state, options.now), options.seedWeight);
  const seeds = options.seeds ?? retrieveWithSynonyms(options.config, options.input, store);
  return buildNeuralContextContribution({
    config: options.config,
    input: options.input,
    seedCandidates: weighSeeds(seedsWithWarmth({ input: options.input, now: options.now, seeds, state: options.state, store }), options.seedWeight),
    store,
  });
}
