import { isNeuralPersonaStructuralNode, type NeuralPersonaGraphSnapshot } from '../character-graph/neural-persona';
import { isGrowthNode } from '../character-growth/growthRules';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { PetConfig } from '../types';
import { ASK_WORDS_PER_RUN, buildAskWordsPrompt, hasAskWords, parseAskWords, withAskWordTags } from './askWords';
import { createNeuralMemoryRepository } from './neuralMemoryStaging';

// Gives older memories their question words (askWords.ts) while she dreams: up to
// ASK_WORDS_PER_RUN per run, newest first, one model call. Runs after the topic pages
// (character-memory/useMemoryDreaming.ts). Logs counts only.

const ASK_TIMEOUT_MS = 60_000;
// Thinking models think first: at 4000 only the thinking came back, the answer was cut off (12-17 test).
const ASK_MAX_OUTPUT_TOKENS = 12000;

/** Plain memories that have no question words yet, newest first. */
export function memoriesWithoutAskWords(graph: NeuralPersonaGraphSnapshot) {
  return graph.nodes
    .filter((node) => node.status === 'active' && !isNeuralPersonaStructuralNode(node)
      && node.type !== 'persona-anchor' && node.type !== 'cognitive-topic' && !isGrowthNode(node)
      && node.influenceSummary.trim() && !hasAskWords(node))
    .sort((left, right) => right.createdAt - left.createdAt);
}

export async function refreshAskWords(input: { roleId: string; settings: PetConfig['settings'] }) {
  const repository = createNeuralMemoryRepository();
  const loaded = await repository.load(input.roleId);
  if (loaded.status !== 'ok') return { given: 0 };
  const batch = memoriesWithoutAskWords(loaded.record.graph).slice(0, ASK_WORDS_PER_RUN);
  if (!batch.length) return { given: 0 };
  // Short ids in the prompt (m0, m1 …): fewer tokens, and the model can't mistype a long node id.
  const ids = new Map(batch.map((node, index) => [`m${index}`, node.nodeId]));
  const prompt = buildAskWordsPrompt(batch.map((node, index) => ({ id: `m${index}`, text: node.influenceSummary.trim().slice(0, 160) })));
  const { getConfiguredCognitionResponse } = await import('../services/geminiService');
  let output: string;
  try {
    output = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, input.settings, {
      allowReasoningContentFallback: true,
      maxTokensOverride: ASK_MAX_OUTPUT_TOKENS,
      task: 'memory-retrieval',
      timeoutMs: ASK_TIMEOUT_MS,
    });
  } catch (error) {
    pushFrontendRuntimeLog('角色记忆', '问法词：这次没补成，下次再来', { message: error instanceof Error ? error.message : String(error), petId: input.roleId });
    return { given: 0 };
  }
  const words = new Map([...parseAskWords(output, new Set(ids.keys()))].map(([id, list]) => [ids.get(id)!, list]));
  if (!words.size) {
    pushFrontendRuntimeLog('角色记忆', '问法词：模型回的不是可用的格式', { outputChars: output.length, petId: input.roleId });
    return { given: 0 };
  }
  const written = await repository.transact({
    expectedRevision: loaded.record.revision,
    roleId: input.roleId,
    update: (graph) => ({
      ...graph,
      graphVersion: `neural-graph.r${loaded.record.revision + 1}`,
      nodes: graph.nodes.map((node) => (words.has(node.nodeId) && !hasAskWords(node) ? { ...node, tags: withAskWordTags(node.tags, words.get(node.nodeId)!) } : node)),
    }),
  }).catch(() => null);
  if (written?.status !== 'ok') {
    pushFrontendRuntimeLog('角色记忆', '问法词：写入没成功（记忆刚好在变），下次再来', { petId: input.roleId, status: written?.status ?? 'error' });
    return { given: 0 };
  }
  pushFrontendRuntimeLog('角色记忆', '问法词：给旧记忆补上了', { asked: batch.length, given: words.size, petId: input.roleId });
  return { given: words.size };
}
