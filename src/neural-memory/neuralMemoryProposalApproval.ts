import { isMainSession } from '../chat-sessions/sessionMemory';
import { addSharedUserMemoryItem, listSharedUserMemory, updateSharedUserMemoryItem } from '../character-memory/sharedUserMemory';
import { applyGrowthProposal } from '../character-growth/growthApply';
import type { PetConfig } from '../types';
import { removeNeuralMemoryProposal } from './neuralMemoryProposalConfig';
import type { NeuralMemoryProposal } from './neuralMemoryProposalTypes';
import { createNeuralMemoryRepository, stageNeuralMemoryProposal } from './neuralMemoryStaging';
import { isGrowthNode } from '../character-growth/growthRules';
import { readMemoryLedger, recordMemoryEvent, recordMemorySession, recordMemorySource } from './memoryLedger';
import { withoutFollowUpConcern } from './memoryFollowUp';
import { readCharacterCognition, updateCharacterCognition } from '../character-cognition/characterCognitionStore';

// Approving a memory proposal — the same whether the user clicks 记住 in the chat window or
// answers her spoken question ("好" / "记住吧", 2026-11-20). Returns the config without the
// proposal (null when nothing changed) and a plain-language result.

/**
 * A side session does not rewrite what the main session remembers: its correction of a main
 * memory (or of a main "关于你" item) becomes its own new memory instead (sessionMemory.ts).
 */
function keepMainMemoriesUntouched(config: PetConfig, proposal: NeuralMemoryProposal): NeuralMemoryProposal {
  if (isMainSession(proposal.sessionId)) return proposal;
  let next = proposal;
  if (proposal.replacesNodeId && isMainSession(readMemoryLedger(proposal.roleId)[proposal.replacesNodeId]?.session)) {
    next = { ...next, outcomeOfPlanDay: undefined, replacesNodeId: undefined, replacesText: undefined };
  }
  if (proposal.replacesSharedId && isMainSession(listSharedUserMemory(config).find((item) => item.id === proposal.replacesSharedId)?.sessionId)) {
    next = { ...next, replacesSharedId: undefined };
  }
  return next;
}

export type ProposalApprovalOutcome =
  | { config: PetConfig; message: string; ok: true }
  | { config: null; message: string; ok: false };

/** by: 'auto' when 自动记住 let it in; otherwise the user clicked or said 记住 (their word lifts the source cap). */
/**
 * `latest`: where the newest config is read once the memory is written (12-15, switching check: the
 * config given at the start was returned with only the proposal removed, so a change made while the
 * graph was being written — a speech speed set in the settings window — was undone).
 */
export async function approveNeuralMemoryProposal(config: PetConfig, original: NeuralMemoryProposal, content: string, options: { by?: 'auto' | 'user'; latest?: () => PetConfig } = {}): Promise<ProposalApprovalOutcome> {
  const proposal = keepMainMemoriesUntouched(config, original);
  if (proposal.scope === 'shared') {
    const withoutProposal = removeNeuralMemoryProposal(config, proposal.id);
    const replaced = proposal.replacesSharedId && listSharedUserMemory(withoutProposal).some((item) => item.id === proposal.replacesSharedId);
    return {
      config: replaced
        ? updateSharedUserMemoryItem(withoutProposal, proposal.replacesSharedId as string, content)
        : addSharedUserMemoryItem(withoutProposal, { kind: proposal.sharedKind, sessionId: proposal.sessionId, text: content }),
      message: '已记到「关于你」，所有角色都会知道。',
      ok: true,
    };
  }
  // A growth she proposed (src/character-growth) is part of her at once; a memory is active at once too.
  const result = proposal.growth ? await applyGrowthProposal(proposal, content) : await stageNeuralMemoryProposal(proposal, content);
  // A repeated approval (another window, a retried click) already wrote this proposal.
  const alreadyThere = result.status === 'invalid' && result.reason === 'node-already-exists';
  if (result.status === 'ok' && !proposal.growth) {
    // Its history (memoryLedger.ts): the user's own word is the evidence behind a memory.
    if (proposal.replacesNodeId) recordMemoryEvent(proposal.roleId, proposal.replacesNodeId, { at: Date.now(), from: proposal.replacesText ?? '', kind: 'corrected' });
    // The ending is known: she stops wanting to ask how it went.
    if (proposal.replacesNodeId && proposal.outcomeOfPlanDay && readCharacterCognition(proposal.roleId)) {
      updateCharacterCognition(proposal.roleId, (current) => withoutFollowUpConcern(current, proposal.replacesNodeId as string, Date.now()));
    }
    else recordMemoryEvent(proposal.roleId, `memory-${proposal.id}`, { at: Date.now(), kind: 'approved' });
    // Where it came from (memorySource.ts): a rewrite takes the new wording's source.
    if (proposal.origin) recordMemorySource(proposal.roleId, proposal.replacesNodeId ?? `memory-${proposal.id}`, { by: options.by ?? 'user', ...(proposal.origin.name ? { name: proposal.origin.name } : {}), source: proposal.origin.kind });
    // Learned in a side session: only that session recalls it (sessionMemory.ts).
    recordMemorySession(proposal.roleId, proposal.replacesNodeId ?? `memory-${proposal.id}`, proposal.sessionId);
  }
  if (result.status === 'ok' || alreadyThere) {
    return {
      config: removeNeuralMemoryProposal(options.latest?.() ?? config, proposal.id),
      message: proposal.growth
        ? '已经是她的一部分了。在设置 → 知识记忆人格 → 人格节点的“成长日记”里能看到、改或删。'
        : proposal.replacesNodeId
          ? proposal.outcomeOfPlanDay
            ? `记好了：那件安排（${proposal.outcomeOfPlanDay}）已经改成结果，原来的说法留在“来历”里。`
            : (await growthsResting(proposal.roleId, proposal.replacesNodeId)) + '改好了：以前那条已经改成新的说法，不会两条都留着。'
          : '记住了，聊天时她就会用上。在设置 → 知识记忆人格的记忆列表里能改或删。',
      ok: true,
    };
  }
  return { config: null, message: result.status === 'conflict' ? '图谱刚被修改过，请再点一次“记住”。' : `记录失败：${'reason' in result ? String(result.reason) : '未知原因'}`, ok: false };
}

/** A corrected memory that a growth grew from: say so, so the user can look at that growth too (memoryDependencies.ts). */
async function growthsResting(roleId: string, nodeId: string) {
  try {
    const loaded = await createNeuralMemoryRepository().load(roleId);
    if (loaded.status !== 'ok') return '';
    const graph = loaded.record.graph;
    const growths = graph.edges
      .filter((edge) => edge.sourceNodeId === nodeId && edge.relationType === 'supports')
      .map((edge) => graph.nodes.find((node) => node.nodeId === edge.targetNodeId))
      .filter((node) => node && node.status !== 'deleted' && isGrowthNode(node));
    return growths.length ? `（她有 ${growths.length} 条成长是从这条得出的，成长日记里标了“依据改过了”，可以去看看还对不对）` : '';
  } catch {
    return '';
  }
}
