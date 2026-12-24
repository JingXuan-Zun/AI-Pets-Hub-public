import { currentChatSessionId } from '../../chat-sessions/chatSessionRuntime';
import { graphStoreForSession } from '../../chat-sessions/sessionMemory';
import {
  DEFAULT_NEURAL_PERSONA_CONFIG,
  DEFAULT_NEURAL_PERSONA_FEATURE_FLAGS,
  createNeuralPersonaDesktopStorage,
  createNeuralPersonaTagIndex,
  retrieveNeuralPersonaCandidatesWithSemantic,
  createNeuralPersonaGraphRepository,
  createReadonlyNeuralPersonaGraphStore,
  resolveNeuralPersonaMode,
  type NeuralContextContribution,
  type NeuralPersonaGraphRepository,
  type NeuralPersonaMode,
  type NeuralPersonaContextInput,
  type NeuralPersonaProviderDataPolicy,
  type ReadonlyNeuralPersonaGraphStore,
  type NeuralPersonaSemanticRetrievalDiagnostic,
  type NeuralPersonaSemanticRetrievalProvider,
  type NeuralPersonaTrace,
} from '../../character-graph/neural-persona';
import type { DesktopPetChatMode } from '../../types';
import { buildLivingNeuralContext, directRecalls, emptyNeuralActivity, noteNeuralRecall, recallToNote, storeWithLearnedLinks } from '../../neural-memory/neuralActivity';
import { readNeuralActivity, saveNeuralActivity } from '../../neural-memory/neuralActivityStore';
import { readMemoryLedger, recordMemoryRecall } from '../../neural-memory/memoryLedger';
import { readTopicPages, topicPagesForRecall } from '../../neural-memory/topicPages';
import { growthBasis, growthBasisVerdict } from '../../neural-memory/memoryDependencies';
import { isGrowthNode } from '../../character-growth/growthRules';
import { isWebMemoryNodeId, lifecycleReasons, memoryStatus, recallWeight, type MemoryStatus } from '../../neural-memory/memoryLifecycle';
import { asksAboutSomethingTold } from '../../neural-memory/askWords';

export type SingleChatNeuralContextResult =
  | { reason: string; status: 'classic' | 'unavailable' }
  | { contribution: NeuralContextContribution; semantic?: NeuralPersonaSemanticRetrievalDiagnostic;
    status: 'neural'; trace: NeuralPersonaTrace };

function runtimeRepository() {
  return createNeuralPersonaGraphRepository({
    config: DEFAULT_NEURAL_PERSONA_CONFIG,
    storage: createNeuralPersonaDesktopStorage(),
  });
}

interface LoadSingleChatNeuralContextOptions {
  chatMode: DesktopPetChatMode;
  featureEnabled: boolean;
  includePrivate?: boolean;
  now?: number;
  promptText: string;
  repository?: Pick<NeuralPersonaGraphRepository, 'load'>;
  requestId: string;
  requestedMode?: NeuralPersonaMode;
  roleId: string;
  /** false = plain recall, nothing remembered between turns (tests, diagnostics). */
  activity?: boolean;
  /** Memories a pending "rewrite" proposal contradicts (the user said otherwise, not yet approved). */
  contestedNodeIds?: string[];
  semantic?: {
    dataPolicy: NeuralPersonaProviderDataPolicy;
    provider: NeuralPersonaSemanticRetrievalProvider;
    signal?: AbortSignal;
  };
}

function createContextInput(
  options: LoadSingleChatNeuralContextOptions,
  now: number,
): NeuralPersonaContextInput {
  return {
    groupIds: [], includePrivate: options.includePrivate ?? true, now,
    query: options.promptText, requestId: options.requestId, roleId: options.roleId,
    sessionId: `single:${options.roleId}`, subgroupIds: [], turnId: options.requestId,
  };
}

// The living brain (2026-12-01, neuralActivity.ts): what is still warm and the links she learned
// take part in recall; afterwards the memories that came up get warmer and wire together.
async function buildContext(
  options: LoadSingleChatNeuralContextOptions,
  input: NeuralPersonaContextInput,
  store: ReadonlyNeuralPersonaGraphStore,
) {
  const now = input.now;
  const state = options.activity === false ? emptyNeuralActivity() : readNeuralActivity(options.roleId);
  // The memory lifecycle (memoryLifecycle.ts): contested and outdated memories count less.
  const ledger = readMemoryLedger(options.roleId);
  const contested = new Set(options.contestedNodeIds ?? []);
  const plainStatusOf = (nodeId: string) => {
    const node = store.getNode(nodeId);
    return node ? memoryStatus({ contested: contested.has(nodeId), createdAt: node.createdAt, history: ledger[nodeId], now, protected: node.protected, text: node.influenceSummary, fromWeb: isWebMemoryNodeId(nodeId) }) : null;
  };
  // A growth also looks at the memories it grew from (memoryDependencies.ts). Asked many times per turn: cached.
  const statusCache = new Map<string, MemoryStatus | null>();
  const statusOf = (nodeId: string) => {
    if (statusCache.has(nodeId)) return statusCache.get(nodeId)!;
    const node = store.getNode(nodeId);
    let status = plainStatusOf(nodeId);
    if (status && node && isGrowthNode(node)) {
      const basis = growthBasis({ alive: (id) => { const other = store.getNode(id); return Boolean(other && other.status !== 'deleted'); }, edges: store.listEdges(), growth: node, ledger, statusOf: plainStatusOf });
      const verdict = growthBasisVerdict(basis);
      if (verdict === 'changed' || verdict === 'weak') status = { ...status, shakyBasis: true };
      // Its source travels with it: drawn mostly from what she read online, it is labelled so too.
      if (basis.total && basis.fromWeb * 2 >= basis.total) status = { ...status, fromWeb: true };
    }
    statusCache.set(nodeId, status);
    return status;
  };
  const seedWeight = (nodeId: string) => { const status = statusOf(nodeId); return status ? recallWeight(status) : 1; };
  let built: ReturnType<typeof buildLivingNeuralContext> & { semantic?: NeuralPersonaSemanticRetrievalDiagnostic };
  if (options.semantic) {
    const learnedStore = storeWithLearnedLinks(store, state, now);
    const retrieval = await retrieveNeuralPersonaCandidatesWithSemantic({
      config: DEFAULT_NEURAL_PERSONA_CONFIG,
      dataPolicy: options.semantic.dataPolicy,
      input,
      semanticProvider: options.semantic.provider,
      signal: options.semantic.signal,
      store: learnedStore,
      tagIndex: createNeuralPersonaTagIndex(learnedStore),
    });
    built = { ...buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input, now, seedWeight, seeds: retrieval.candidates, state, store }), semantic: retrieval.semantic };
  } else {
    built = buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input, now, seedWeight, state, store });
  }
  if (options.activity !== false) saveNeuralActivity(options.roleId, noteNeuralRecall(state, recallToNote(built), now, directRecalls(built)));
  return withMemoryLifecycle(built, statusOf, options.roleId, now, options.activity !== false);
}

/**
 * The memory lifecycle (12-01): a plan whose day is over is labelled as past (she may ask how it
 * went, never treat it as still ahead), and memories the user brought up directly are counted.
 */
function withMemoryLifecycle<T extends { contribution: NeuralContextContribution }>(built: T, statusOf: (nodeId: string) => MemoryStatus | null, roleId: string, now: number, record: boolean): T {
  const influences = built.contribution.influences.map((influence) => {
    const status = statusOf(influence.nodeId);
    const reasons = status ? lifecycleReasons(status) : [];
    return reasons.length ? { ...influence, reason: [...influence.reason, ...reasons] } : influence;
  });
  if (record) {
    recordMemoryRecall(
      roleId,
      built.contribution.influences.map((influence) => influence.nodeId),
      built.contribution.influences.filter((influence) => influence.reason.some((reason) => /keyword|tag|semantic/u.test(reason))).map((influence) => influence.nodeId),
      now,
    );
  }
  return { ...built, contribution: { ...built.contribution, influences } };
}

export async function loadSingleChatNeuralContext(
  options: LoadSingleChatNeuralContextOptions,
): Promise<SingleChatNeuralContextResult> {
  const mode = resolveNeuralPersonaMode(options.requestedMode ?? 'neural', {
    ...DEFAULT_NEURAL_PERSONA_FEATURE_FLAGS,
    enabled: options.featureEnabled,
  });
  if (mode !== 'neural') return { reason: 'feature-disabled-or-classic', status: 'classic' };
  if (options.chatMode !== 'single') return { reason: 'single-chat-only', status: 'classic' };
  try {
    const loaded = await (options.repository ?? runtimeRepository()).load(options.roleId);
    if (loaded.status !== 'ok') return { reason: `graph-${loaded.status}`, status: 'unavailable' };
    const graphStore = createReadonlyNeuralPersonaGraphStore(
      loaded.record.graph,
      DEFAULT_NEURAL_PERSONA_CONFIG,
    );
    if (!graphStore.valid) return { reason: 'graph-invalid', status: 'unavailable' };
    const now = options.now ?? Date.now();
    // Memories learned in other side sessions stay out of this one (sessionMemory.ts).
    const sessionStore = graphStoreForSession(graphStore.store, readMemoryLedger(options.roleId), currentChatSessionId(options.roleId));
    const built = await buildContext(options, createContextInput(options, now), sessionStore);
    const directNodeIds = built.contribution.influences.filter((influence) => influence.reason.some((reason) => /keyword|tag|semantic/u.test(reason))).map((influence) => influence.nodeId);
    // "我上次跟你说的…" with nothing found: she says she doesn't remember (memory test 50, 12-17).
    const nothingRecalledForTold = !directNodeIds.length && asksAboutSomethingTold(options.promptText);
    // Topic pages (12-17) come along only next to memories of their topic that came up directly.
    const topicPages = topicPagesForRecall({
      directNodeIds,
      graph: loaded.record.graph,
      ledger: readMemoryLedger(options.roleId),
      pages: readTopicPages(options.roleId),
    });
    const contribution = {
      ...built.contribution,
      ...(topicPages.length ? { topicPages } : {}),
      ...(nothingRecalledForTold ? { nothingRecalledForTold } : {}),
    };
    return { ...built, contribution, status: 'neural' };
  } catch (error) {
    return {
      reason: error instanceof Error ? error.message : 'neural-context-load-failed',
      status: 'unavailable',
    };
  }
}
