import type { MutableRefObject } from 'react';
import { isNeuralPersonaStructuralNode, type NeuralPersonaGraphSnapshot } from '../character-graph/neural-persona';
import { isGrowthNode } from '../character-growth/growthRules';
import type { MemoryDreamReport } from '../character-memory/characterMemoryTypes';
import { chunkDreamMessages, emptyDreamReport } from '../character-memory/memoryDreaming';
import { listSharedUserMemory } from '../character-memory/sharedUserMemory';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { ChatMessage, PetConfig, PetConfigUpdateHandler } from '../types';
import { readMemoryLedger } from './memoryLedger';
import { listMemoryTopics, memoryTopicOf } from './memoryTopics';
import { appendNeuralMemoryProposals, listNeuralMemoryProposals } from './neuralMemoryProposalConfig';
import {
  buildNeuralDreamPrompt,
  isVouchedMemory,
  NEURAL_DREAM_MAX_PROPOSALS,
  neuralDreamProposals,
  parseNeuralDreamOperations,
  type NeuralDreamNote,
} from './neuralMemoryDreaming';
import { createNeuralMemoryRepository } from './neuralMemoryStaging';
import { isAutoRememberOn } from './useAutoRememberProposals';

// Runs one 知识记忆人格 character's 做梦 (neuralMemoryDreaming.ts has the rules). Called by
// character-memory/useMemoryDreaming.ts, which decides when.

const DREAM_TIMEOUT_MS = 120_000;
const DREAM_MAX_OUTPUT_TOKENS = 12000;
/** How long to wait for 自动记住 to take a chunk's proposals before reading the next chunk. */
const AUTO_REMEMBER_WAIT_MS = 90_000;

let proposalSequence = 0;
const createId = () => {
  proposalSequence += 1;
  return `proposal-dream-${Date.now().toString(36)}-${proposalSequence}`;
};

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Her memories as the dream sees them (main chat only; growths and structure left out). */
export function neuralDreamNotes(graph: NeuralPersonaGraphSnapshot, roleId: string) {
  const ledger = readMemoryLedger(roleId);
  return graph.nodes
    .filter((node) => node.status !== 'deleted' && !isNeuralPersonaStructuralNode(node) && node.type !== 'persona-anchor'
      && node.type !== 'cognitive-topic' && !isGrowthNode(node)
      && (!ledger[node.nodeId]?.session || ledger[node.nodeId]?.session === 'main'))
    .map((node): NeuralDreamNote & { locked: boolean } => {
      const topic = memoryTopicOf(graph, node);
      return {
        createdAt: node.createdAt,
        locked: isVouchedMemory(ledger[node.nodeId], node.protected),
        nodeId: node.nodeId,
        text: node.influenceSummary,
        ...(topic ? { topic } : {}),
      };
    });
}

async function loadGraph(roleId: string) {
  const loaded = await createNeuralMemoryRepository().load(roleId);
  if (loaded.status === 'ok') return loaded.record.graph;
  // No graph yet: nothing remembered, everything found is new.
  return loaded.status === 'missing' ? null : undefined;
}

/**
 * Reads `messages` (already chosen: main chat, not yet dreamt over) and files what it finds as
 * proposals. Returns the report and the newest message covered, or null when nothing was read.
 */
export async function runNeuralMemoryDream(input: {
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
  roleId: string;
  roleName: string;
  messages: ChatMessage[];
  coveredUntil: number;
}): Promise<{ report: MemoryDreamReport; coveredUntil: number } | null> {
  const { configRef, onUpdateConfig, roleId } = input;
  const report = emptyDreamReport(Date.now(), input.messages[0]?.createdAt ?? 0, 0, 0);
  report.via = isAutoRememberOn(configRef.current) ? 'auto' : 'ask';
  let coveredUntil = input.coveredUntil;
  const { getConfiguredCognitionResponse } = await import('../services/geminiService');
  for (const chunk of chunkDreamMessages(input.messages)) {
    const room = NEURAL_DREAM_MAX_PROPOSALS - listNeuralMemoryProposals(configRef.current, roleId).length;
    // The proposal list is full (the user is asked and has not answered): the rest waits.
    if (room <= 0) break;
    const graph = await loadGraph(roleId);
    if (graph === undefined) {
      pushFrontendRuntimeLog('角色记忆', '做梦：记忆图谱读不出来，这次跳过', { petId: roleId });
      break;
    }
    const notes = graph ? neuralDreamNotes(graph, roleId) : [];
    const prompt = buildNeuralDreamPrompt({
      maxProposals: room,
      messages: chunk,
      notes,
      roleName: input.roleName,
      sharedMemories: listSharedUserMemory(configRef.current).map((item) => item.text),
      topics: graph ? listMemoryTopics(graph) : [],
    });
    let output: string;
    try {
      output = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, configRef.current.settings, {
        allowReasoningContentFallback: true,
        maxTokensOverride: DREAM_MAX_OUTPUT_TOKENS,
        task: 'memory-retrieval',
        timeoutMs: DREAM_TIMEOUT_MS,
      });
    } catch (error) {
      pushFrontendRuntimeLog('角色记忆', '做梦：这一段没整理成，下次接着来', {
        message: error instanceof Error ? error.message : String(error), petId: roleId,
      });
      break;
    }
    const userTexts = chunk.filter((message) => message.role === 'user').map((message) => message.text);
    const operations = parseNeuralDreamOperations(output, notes, userTexts, room);
    if (!operations) {
      pushFrontendRuntimeLog('角色记忆', '做梦：模型回的不是可用的格式，下次接着来', {
        hasJson: output.includes('{') && output.includes('}'), outputChars: output.length, petId: roleId,
      });
      break;
    }
    const proposals = neuralDreamProposals({ createId, messages: chunk, notes, now: Date.now(), operations, roleId });
    if (proposals.length) {
      const next = appendNeuralMemoryProposals(configRef.current, proposals);
      const filed = new Set(listNeuralMemoryProposals(next, roleId).map((proposal) => proposal.id));
      const kept = proposals.filter((proposal) => filed.has(proposal.id));
      if (next !== configRef.current) {
        configRef.current = next;
        onUpdateConfig(next, { persist: true });
      }
      kept.forEach((proposal) => {
        if (proposal.replacesNodeId) report.fixed.push({ after: proposal.content, before: proposal.replacesText ?? '' });
        else report.added.push(proposal.content);
      });
      // Let 自动记住 take them before the next part is read, so it sees them as remembered.
      if (kept.length && isAutoRememberOn(configRef.current)) {
        const ids = new Set(kept.map((proposal) => proposal.id));
        const until = Date.now() + AUTO_REMEMBER_WAIT_MS;
        while (Date.now() < until && listNeuralMemoryProposals(configRef.current, roleId).some((proposal) => ids.has(proposal.id))) {
          await sleep(1500);
        }
      }
    }
    report.unsure.push(...operations.unsure);
    coveredUntil = Math.max(coveredUntil, ...chunk.map((message) => message.createdAt ?? 0));
    report.messages += chunk.length;
    report.until = coveredUntil;
  }
  if (input.messages.length && !report.messages) return null;
  return { coveredUntil, report };
}
