import type { PetConfig } from '../../../types';

// Is the user handing this message to another character, or only talking about her? (audit 12-01
// item 13, 2026-12-03). Asked only when a private-chat message names another character.

const JUDGE_TIMEOUT_MS = 8000;

export function delegationJudgePrompt(text: string, helperName: string, chattingName: string) {
  return {
    payload: `用户正在和「${chattingName}」私聊，发来这句话：\n${text.trim().slice(0, 300)}`,
    systemInstruction: `判断用户这句话是不是要「${helperName}」来接手处理（让她去做一件事、交给她办、请她来回答）。只是提到她、聊和她有关的事、请她吃饭、说她生气了、让「${chattingName}」去找她，都不算。只回答一个字：是 或 否。`,
  };
}

/** true: hand it to her; false: not a hand-off; null: no answer (use the strict words). */
export function parseDelegationJudgement(output: string | null | undefined) {
  const answer = (output ?? '').replace(/<think>[\s\S]*?<\/think>/gu, '').trim();
  if (/^(?:否|不是|不)/u.test(answer)) return false;
  if (/^是/u.test(answer)) return true;
  return null;
}

export async function judgeDelegation(text: string, helperName: string, chattingName: string, settings: PetConfig['settings']) {
  try {
    const prompt = delegationJudgePrompt(text, helperName, chattingName);
    const { getConfiguredCognitionResponse } = await import('../../../services/geminiService');
    const output = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, settings, {
      allowReasoningContentFallback: true, task: 'understanding', timeoutMs: JUDGE_TIMEOUT_MS,
    });
    return parseDelegationJudgement(typeof output === 'string' ? output : String(output ?? ''));
  } catch {
    return null;
  }
}
