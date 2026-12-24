import {
  createNeuralPersonaDesktopStorage,
  createNeuralPersonaGraphRepository,
  createNeuralPersonaNodeCommandService,
  DEFAULT_NEURAL_PERSONA_CONFIG,
  isNeuralPersonaStructuralNode,
  type NeuralPersonaGraphRepository,
  type NeuralPersonaNode,
  type NeuralPersonaNodeCommandResult,
} from '../character-graph/neural-persona';
import type { NeuralMemoryProposal } from './neuralMemoryProposalTypes';
import { placeMemoriesInTopics } from './memoryTopics';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { withAskWordTags } from './askWords';

/**
 * Until 2026-11-20 approved memories were written as 'pending-review' (staged): the access
 * policy kept them out of chat until the user organized them in the graph, so a 知识记忆人格
 * character could not remember what the user had just approved. The user decided: approving
 * is enough, so new memories are active at once (organizing the graph is optional). Staged
 * nodes from before can be made active with one click in the memory workspace.
 */
export const NEURAL_MEMORY_STAGED_STATUS = 'pending-review' as const;
export const NEURAL_MEMORY_APPROVED_STATUS = 'active' as const;
export const NEURAL_MEMORY_SOURCE_PREFIX = 'chat-memory:';

export function createNeuralMemoryRepository(): NeuralPersonaGraphRepository {
  return createNeuralPersonaGraphRepository({
    config: DEFAULT_NEURAL_PERSONA_CONFIG,
    storage: createNeuralPersonaDesktopStorage(),
  });
}

// Any pending-review node counts as staged: the node editor may clear sourceRef
// for non-reference types, so the chat source prefix cannot be relied on.
export function isNeuralMemoryStagedNode(node: NeuralPersonaNode) {
  return node.status === NEURAL_MEMORY_STAGED_STATUS;
}

/** Content memories the character already holds, used to avoid duplicate proposals. */
export async function loadNeuralMemorySummaries(
  roleId: string,
  repository = createNeuralMemoryRepository(),
) {
  const loaded = await repository.load(roleId);
  if (loaded.status !== 'ok') return [];
  return loaded.record.graph.nodes
    .filter((node) => node.status !== 'deleted' && !isNeuralPersonaStructuralNode(node)
      && node.type !== 'persona-anchor')
    .map((node) => node.influenceSummary);
}

/** Her memories with their ids (for the contradiction check when a new one is proposed). */
export async function loadNeuralMemoryNotes(roleId: string, repository = createNeuralMemoryRepository()) {
  const loaded = await repository.load(roleId);
  if (loaded.status !== 'ok') return [];
  return loaded.record.graph.nodes
    .filter((node) => node.status !== 'deleted' && !isNeuralPersonaStructuralNode(node) && node.type !== 'persona-anchor')
    .map((node) => ({ createdAt: node.createdAt, nodeId: node.nodeId, text: node.influenceSummary }));
}

let commandSequence = 0;
function commandId(kind: string) {
  commandSequence += 1;
  return `neural-memory:${kind}:${Date.now()}:${commandSequence}`;
}

async function loadOrInitialize(roleId: string, repository: NeuralPersonaGraphRepository) {
  const loaded = await repository.load(roleId);
  if (loaded.status !== 'missing') return loaded;
  const service = createNeuralPersonaNodeCommandService({ repository });
  await service.initializeGraph({ commandId: commandId('initialize'), roleId });
  return repository.load(roleId);
}

export async function stageNeuralMemoryProposal(
  proposal: NeuralMemoryProposal,
  content: string,
  repository = createNeuralMemoryRepository(),
): Promise<NeuralPersonaNodeCommandResult> {
  const loaded = await loadOrInitialize(proposal.roleId, repository);
  if (loaded.status === 'missing') return { reason: 'record-missing', status: 'missing' };
  if (loaded.status === 'corrupt') return loaded;
  const service = createNeuralPersonaNodeCommandService({ repository });
  // A change to something she already remembers rewrites that memory (memoryConflict.ts, 12-01):
  // its topic, links and age stay; only what it says becomes the new situation.
  const replaced = proposal.replacesNodeId
    ? loaded.record.graph.nodes.find((node) => node.nodeId === proposal.replacesNodeId && node.status !== 'deleted')
    : undefined;
  if (replaced) {
    return service.updateNode({
      commandId: commandId('rewrite'),
      expectedRevision: loaded.record.revision,
      nodeId: replaced.nodeId,
      patch: {
        influenceSummary: content.trim(),
        ...(proposal.sourceExcerpt ? { retrievalSummary: proposal.sourceExcerpt } : {}),
        ...(proposal.askWords?.length ? { tags: withAskWordTags(replaced.tags, proposal.askWords) } : {}),
      },
      roleId: proposal.roleId,
    });
  }
  const created = await service.createNode({
    commandId: commandId('stage'),
    expectedRevision: loaded.record.revision,
    roleId: proposal.roleId,
    node: {
      baseWeight: 0.6,
      confidence: 0.8,
      decayRate: 0.02,
      influenceSummary: content.trim(),
      nodeId: `memory-${proposal.id}`,
      plasticity: 0.3,
      protected: false,
      retrievalSummary: proposal.sourceExcerpt || undefined,
      scope: 'private',
      sourceRef: `${NEURAL_MEMORY_SOURCE_PREFIX}${proposal.sourceMessageIds[0] ?? proposal.id}`,
      stability: 0.6,
      status: NEURAL_MEMORY_APPROVED_STATUS,
      tags: withAskWordTags([], proposal.askWords ?? []),
      type: proposal.type,
    },
  });
  // Under its topic right away (memoryTopics.ts); a failure here leaves it ungrouped, never unsaved.
  if (created.status === 'ok' && proposal.topic) {
    const nodeId = `memory-${proposal.id}`;
    const revision = created.record.revision;
    const placed = await repository.transact({
      expectedRevision: revision,
      roleId: proposal.roleId,
      update: (graph) => ({ ...placeMemoriesInTopics(graph, proposal.roleId, [{ nodeId, topic: proposal.topic! }], Date.now()), graphVersion: `neural-graph.r${revision + 1}` }),
    }).catch(() => null);
    if (placed?.status === 'ok') return { ...created, record: placed.record };
    // Saved, just not under its topic: say so instead of failing quietly (weekly study 12-01).
    pushFrontendRuntimeLog('角色记忆', '记忆已保存，但没能放进主题', { nodeId, status: placed?.status ?? 'error' });
  }
  return created;
}
