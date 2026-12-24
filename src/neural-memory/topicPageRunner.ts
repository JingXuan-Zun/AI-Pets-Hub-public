import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { PetConfig } from '../types';
import { readMemoryLedger } from './memoryLedger';
import { createNeuralMemoryRepository } from './neuralMemoryStaging';
import {
  buildTopicPagePrompt,
  memoriesByTopic,
  parseTopicPage,
  prunedTopicPages,
  readTopicPages,
  saveTopicPages,
  TOPIC_PAGES_PER_RUN,
  topicPagesDue,
  topicSourceHash,
} from './topicPages';

// Writes the topic pages that are missing or behind (topicPages.ts has the rules). Runs after a
// 知识记忆人格 character's dream (character-memory/useMemoryDreaming.ts).

const PAGE_TIMEOUT_MS = 60_000;
const PAGE_MAX_OUTPUT_TOKENS = 4000;

export async function refreshTopicPages(input: { roleId: string; roleName: string; settings: PetConfig['settings'] }) {
  const loaded = await createNeuralMemoryRepository().load(input.roleId);
  if (loaded.status !== 'ok') return { written: [] as string[] };
  const groups = memoriesByTopic(loaded.record.graph, readMemoryLedger(input.roleId));
  let pages = prunedTopicPages(groups, readTopicPages(input.roleId));
  const due = topicPagesDue(groups, pages).slice(0, TOPIC_PAGES_PER_RUN);
  const written: string[] = [];
  const { getConfiguredCognitionResponse } = await import('../services/geminiService');
  for (const { memories, topic } of due) {
    const prompt = buildTopicPagePrompt({ memories, roleName: input.roleName, topic });
    let output: string;
    try {
      output = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, input.settings, {
        allowReasoningContentFallback: true,
        maxTokensOverride: PAGE_MAX_OUTPUT_TOKENS,
        task: 'memory-retrieval',
        timeoutMs: PAGE_TIMEOUT_MS,
      });
    } catch (error) {
      pushFrontendRuntimeLog('角色记忆', '主题页：这一页没写成，下次再来', {
        message: error instanceof Error ? error.message : String(error), petId: input.roleId,
      });
      break;
    }
    const page = parseTopicPage(output, memories);
    if (!page) {
      pushFrontendRuntimeLog('角色记忆', '主题页：模型回的不是可用的格式', { outputChars: output.length, petId: input.roleId });
      continue;
    }
    pages = { ...pages, [topic]: { from: page.used, sourceHash: topicSourceHash(memories), text: page.text, topic, updatedAt: Date.now() } };
    written.push(topic);
  }
  saveTopicPages(input.roleId, pages);
  if (due.length) pushFrontendRuntimeLog('角色记忆', '主题页：整理了几个主题', { due: due.length, petId: input.roleId, written: written.length });
  return { written };
}
