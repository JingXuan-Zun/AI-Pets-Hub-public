import type { PetConfig } from '../types';
import {
  buildTopicTidyPrompt,
  listMemoryTopics,
  parseTopicTidy,
  placeMemoriesInTopics,
  removeMemories,
  TOPIC_TIDY_BATCH,
  ungroupedMemories,
} from './memoryTopics';
import { createNeuralMemoryRepository } from './neuralMemoryStaging';

// Reading and writing memory topics in her saved graph (memoryTopics.ts has the rules).

type Repository = ReturnType<typeof createNeuralMemoryRepository>;

export async function loadMemoryTopics(roleId: string, repository: Repository = createNeuralMemoryRepository()) {
  const loaded = await repository.load(roleId);
  return loaded.status === 'ok' ? listMemoryTopics(loaded.record.graph) : [];
}

/** Writes topic assignments in one change of her graph (retried once if it changed meanwhile). */
export async function assignMemoryTopics(
  roleId: string,
  assignments: Array<{ nodeId: string; topic: string }>,
  repository: Repository = createNeuralMemoryRepository(),
) {
  if (!assignments.length) return { ok: true as const, placed: 0 };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const loaded = await repository.load(roleId);
    if (loaded.status !== 'ok') return { ok: false as const, reason: loaded.status };
    const revision = loaded.record.revision;
    const result = await repository.transact({
      expectedRevision: revision,
      roleId,
      update: (graph) => ({ ...placeMemoriesInTopics(graph, roleId, assignments, Date.now()), graphVersion: `neural-graph.r${revision + 1}` }),
    });
    if (result.status === 'ok') return { ok: true as const, placed: assignments.length };
    if (result.status !== 'conflict') return { ok: false as const, reason: result.status };
  }
  return { ok: false as const, reason: 'conflict' };
}

/**
 * The 整理分组 button: every memory without a topic gets one from the model, in batches of
 * TOPIC_TIDY_BATCH, reusing the topics she already has. Reports progress after each batch.
 */
export async function tidyMemoryTopics(options: {
  settings: PetConfig['settings'];
  onProgress?: (done: number, total: number) => void;
  roleId: string;
  roleName: string;
  repository?: Repository;
}) {
  const repository = options.repository ?? createNeuralMemoryRepository();
  const loaded = await repository.load(options.roleId);
  if (loaded.status !== 'ok') return { ok: false as const, placed: 0, reason: loaded.status };
  const pending = ungroupedMemories(loaded.record.graph);
  const topics = listMemoryTopics(loaded.record.graph);
  const { getConfiguredCognitionResponse } = await import('../services/geminiService');
  let placed = 0;
  for (let start = 0; start < pending.length; start += TOPIC_TIDY_BATCH) {
    const batch = pending.slice(start, start + TOPIC_TIDY_BATCH).map((node) => ({ id: node.nodeId, text: node.influenceSummary }));
    const prompt = buildTopicTidyPrompt({ memories: batch, roleName: options.roleName, topics });
    const output = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, options.settings, {
      allowReasoningContentFallback: true,
      maxTokensOverride: 4000,
      task: 'memory-retrieval',
      timeoutMs: 90_000,
    });
    const assignments = parseTopicTidy(output, batch.map((item) => item.id));
    const written = await assignMemoryTopics(options.roleId, assignments, repository);
    if (!written.ok) return { ok: false as const, placed, reason: written.reason };
    placed += assignments.length;
    assignments.forEach((item) => { if (!topics.includes(item.topic)) topics.push(item.topic); });
    options.onProgress?.(Math.min(start + TOPIC_TIDY_BATCH, pending.length), pending.length);
  }
  return { ok: true as const, placed, total: pending.length };
}

/** Deletes several memories in one change of her graph (one recovery snapshot covers them all). */
export async function deleteMemories(roleId: string, nodeIds: string[], repository: Repository = createNeuralMemoryRepository()) {
  if (!nodeIds.length) return { deleted: 0, ok: true as const };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const loaded = await repository.load(roleId);
    if (loaded.status !== 'ok') return { deleted: 0, ok: false as const, reason: loaded.status };
    const revision = loaded.record.revision;
    const before = loaded.record.graph.nodes.length;
    let after = before;
    const result = await repository.transact({
      expectedRevision: revision,
      roleId,
      update: (graph) => {
        const next = removeMemories(graph, nodeIds);
        after = next.nodes.length;
        return { ...next, graphVersion: `neural-graph.r${revision + 1}` };
      },
    });
    if (result.status === 'ok') return { deleted: nodeIds.filter((id) => !result.record.graph.nodes.some((node) => node.nodeId === id)).length, ok: true as const, removedNodes: before - after };
    if (result.status !== 'conflict') return { deleted: 0, ok: false as const, reason: result.status };
  }
  return { deleted: 0, ok: false as const, reason: 'conflict' };
}
