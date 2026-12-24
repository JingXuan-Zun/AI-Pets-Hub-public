import { useEffect, type MutableRefObject } from 'react';
import { MAIN_CHAT_SESSION_ID } from '../chat-sessions/chatSessions';
import { viewMemoryStateForSession } from '../chat-sessions/sessionMemory';
import { desktopPetChatStore } from '../chatStore';
import { buildScopedChatHistory } from '../components/chat/chatScopedContextUtils';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { getDesktopPetSlots } from '../multiPetRoster';
import type { PetConfig, PetConfigUpdateHandler } from '../types';
import { normalizeCharacterMemoryState, type CharacterMemoryState, type MemoryDreamReport } from './characterMemoryTypes';
import {
  applyMemoryDreamOperations,
  buildMemoryDreamPrompt,
  chunkDreamMessages,
  DREAM_REPORTS_KEPT,
  emptyDreamReport,
  isMemoryDreamDue,
  parseMemoryDreamOperations,
  selectDreamMessages,
} from './memoryDreaming';
import { listSharedUserMemory } from './sharedUserMemory';
import { runNeuralMemoryDream } from '../neural-memory/neuralMemoryDreamRunner';
import { refreshTopicPages } from '../neural-memory/topicPageRunner';
import { refreshAskWords } from '../neural-memory/askWordsRunner';
import { updateCharacterMemoryState } from './useCharacterMemoryMaintenance';

// Runs 做梦 (memoryDreaming.ts) in the background of the pet window: checks every minute; a
// character is due once a day when the computer has been idle a while (or at the first check after
// startup, "第二天开机后"), or right away when the memory page asked for it.

const FIRST_CHECK_MS = 3 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 1000;
const IDLE_SECONDS = 10 * 60;
const DREAM_TIMEOUT_MS = 120_000;
// Thinking models spend most of the budget thinking over a long chat: at 2400 (raised to the 4000
// background floor) the answer was cut off and only the thinking came back (found in the first test).
const DREAM_MAX_OUTPUT_TOKENS = 12000;
/** After a failed run, wait this long before trying that character again (no retry every minute). */
const RETRY_AFTER_FAILURE_MS = 30 * 60 * 1000;

async function computerIdle() {
  try {
    const seconds = await window.desktopPetShell?.getSystemIdleSeconds?.();
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= IDLE_SECONDS;
  } catch {
    return false;
  }
}

function mainState(config: PetConfig, roleId: string) {
  const slot = getDesktopPetSlots(config).find((entry) => entry.id === roleId);
  return slot ? viewMemoryStateForSession(normalizeCharacterMemoryState(slot.personality.memoryState), MAIN_CHAT_SESSION_ID) : null;
}

function mainHistory(roleId: string) {
  return buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', roleId, MAIN_CHAT_SESSION_ID);
}

/** One character's run. Exported for the memory test runner. */
export async function runMemoryDream(input: {
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
  roleId: string;
  roleName: string;
  requested: boolean;
}) {
  const { configRef, onUpdateConfig, roleId } = input;
  const commit = (update: (state: CharacterMemoryState) => CharacterMemoryState) => {
    const next = updateCharacterMemoryState(configRef.current, roleId, update, MAIN_CHAT_SESSION_ID);
    if (next === configRef.current) return;
    configRef.current = next;
    onUpdateConfig(next, { persist: true });
  };
  const start = mainState(configRef.current, roleId);
  if (!start) return null;
  const messages = selectDreamMessages(mainHistory(roleId), start.dream?.coveredUntil ?? 0);
  const now = Date.now();
  const report: MemoryDreamReport = emptyDreamReport(now, messages[0]?.createdAt ?? 0, 0, 0);
  const backup = start.items;
  let coveredUntil = start.dream?.coveredUntil ?? 0;
  const { getConfiguredCognitionResponse } = await import('../services/geminiService');
  for (const chunk of chunkDreamMessages(messages)) {
    const state = mainState(configRef.current, roleId);
    if (!state) break;
    const prompt = buildMemoryDreamPrompt({
      items: state.items,
      messages: chunk,
      roleName: input.roleName,
      sharedMemories: listSharedUserMemory(configRef.current).map((item) => item.text),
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
    const operations = parseMemoryDreamOperations(output, state.items, userTexts);
    if (!operations) {
      pushFrontendRuntimeLog('角色记忆', '做梦：模型回的不是可用的格式，下次接着来', {
        hasJson: output.includes('{') && output.includes('}'), outputChars: output.length, petId: roleId,
      });
      break;
    }
    commit((current) => applyMemoryDreamOperations(current, operations, report, backup));
    coveredUntil = Math.max(coveredUntil, ...chunk.map((message) => message.createdAt ?? 0));
    report.messages += chunk.length;
    report.until = coveredUntil;
  }
  // Nothing read at all (failed on the first part): try again at the next due check.
  if (messages.length && !report.messages) return null;
  const finishedAt = Date.now();
  commit((current) => ({
    ...current,
    dream: {
      coveredUntil,
      lastAt: finishedAt,
      reports: [report, ...(current.dream?.reports ?? [])].slice(0, DREAM_REPORTS_KEPT),
    },
  }));
  pushFrontendRuntimeLog('角色记忆', '做梦：回头整理了记忆', {
    added: report.added.length,
    fixed: report.fixed.length,
    merged: report.merged.length,
    messages: report.messages,
    petId: roleId,
    requested: input.requested,
    unsure: report.unsure.length,
  });
  return report;
}

/** A 知识记忆人格 character's run: what she finds becomes memory proposals (neuralMemoryDreaming.ts). */
export async function runNeuralRoleDream(input: {
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
  roleId: string;
  roleName: string;
  requested: boolean;
}) {
  const { configRef, onUpdateConfig, roleId } = input;
  const start = mainState(configRef.current, roleId);
  if (!start) return null;
  const messages = selectDreamMessages(mainHistory(roleId), start.dream?.coveredUntil ?? 0);
  const result = await runNeuralMemoryDream({
    configRef, coveredUntil: start.dream?.coveredUntil ?? 0, messages, onUpdateConfig, roleId, roleName: input.roleName,
  });
  if (!result) return null;
  // Topic pages (12-17): rewritten for topics whose memories changed. A failure only skips them.
  const pages = await refreshTopicPages({ roleId, roleName: input.roleName, settings: configRef.current.settings })
    .catch(() => ({ written: [] as string[] }));
  if (pages.written.length) result.report.pages = pages.written;
  // Older memories get the words a question about them would use (askWords.ts, 12-17).
  await refreshAskWords({ roleId, settings: configRef.current.settings }).catch(() => ({ given: 0 }));
  const finishedAt = Date.now();
  const next = updateCharacterMemoryState(configRef.current, roleId, (current) => ({
    ...current,
    dream: {
      coveredUntil: result.coveredUntil,
      lastAt: finishedAt,
      reports: [result.report, ...(current.dream?.reports ?? [])].slice(0, DREAM_REPORTS_KEPT),
    },
  }), MAIN_CHAT_SESSION_ID);
  if (next !== configRef.current) {
    configRef.current = next;
    onUpdateConfig(next, { persist: true });
  }
  pushFrontendRuntimeLog('角色记忆', '做梦：回头整理了记忆（知识记忆）', {
    added: result.report.added.length,
    fixed: result.report.fixed.length,
    messages: result.report.messages,
    petId: roleId,
    requested: input.requested,
    unsure: result.report.unsure.length,
    via: result.report.via,
  });
  return result.report;
}

export function useMemoryDreaming(options: {
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
}) {
  const { configRef, onUpdateConfig } = options;
  useEffect(() => {
    let running = false;
    let firstCheck = true;
    const failedAt = new Map<string, number>();
    const check = async () => {
      if (running) return;
      running = true;
      try {
        const startupCheck = firstCheck;
        firstCheck = false;
        let idle: boolean | null = null;
        for (const slot of getDesktopPetSlots(configRef.current)) {
          // Knowledge-memory characters: what she finds goes in as memory proposals (12-15).
          const neural = slot.personality.neuralPersonaChatEnabled === true;
          const state = mainState(configRef.current, slot.id);
          if (!state || Date.now() - (failedAt.get(slot.id) ?? 0) < RETRY_AFTER_FAILURE_MS) continue;
          const newMessages = selectDreamMessages(mainHistory(slot.id), state.dream?.coveredUntil ?? 0).length;
          const requested = Boolean(state.dream?.requestedAt && state.dream.requestedAt > state.dream.lastAt);
          if (!requested && newMessages === 0) continue;
          if (!requested && idle === null) idle = startupCheck || await computerIdle();
          const due = isMemoryDreamDue({ dream: state.dream, idle: Boolean(idle), newMessages });
          if (!due) continue;
          const report = await (neural ? runNeuralRoleDream : runMemoryDream)({
            configRef, onUpdateConfig, requested: due !== 'daily', roleId: slot.id, roleName: slot.personality.name || slot.label,
          }).catch((error: unknown) => {
            pushFrontendRuntimeLog('角色记忆', '做梦出错，过一会儿再试', {
              message: error instanceof Error ? error.message : String(error), petId: slot.id,
            });
            return null;
          });
          if (report) failedAt.delete(slot.id);
          else failedAt.set(slot.id, Date.now());
        }
      } finally {
        running = false;
      }
    };
    const first = window.setTimeout(() => { void check(); }, FIRST_CHECK_MS);
    const timer = window.setInterval(() => { if (!firstCheck) void check(); }, CHECK_EVERY_MS);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [configRef, onUpdateConfig]);
}
