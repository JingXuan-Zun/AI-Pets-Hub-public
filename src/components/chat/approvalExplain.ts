import { desktopPetChatStore } from '../../chatStore';
import { buildScopedChatHistory } from './chatScopedContextUtils';
import { settingsForPet } from '../../settings/apiProfiles';
import { getDesktopPetSlot } from '../../multiPetRoster';
import type { ChatMessageImageAttachment, PetConfig } from '../../types';
import { latestPendingAgentLoopApprovalId } from './runController/agentLoopApprovalRegistry';

// While a confirmation card waits (user, 12-01): whatever the user says that is not a clear yes/no
// must not touch the task. It used to start a new turn, which stopped the waiting task (= "no")
// and the new turn asked the same card again; on WeChat/QQ it only got "还在等你确认上一步". Now
// one side reply, in character and without tools, for every channel (chat window, voice, WeChat,
// QQ): a question about the card is explained, anything else is answered, a new request is put
// after the card — and she always ends by saying the step still waits. The card stays as it is.

/** The card that is waiting now (its title, details, and whether it can be undone). */
export function findPendingApproval(approvalId = latestPendingAgentLoopApprovalId()) {
  if (!approvalId) return null;
  const messages = desktopPetChatStore.getState().messages;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const pending = messages[index]?.agentLoopRun?.pendingApproval;
    if (pending?.id === approvalId) return pending;
  }
  return null;
}

export const HOW_TO_ANSWER = '要做就回“好”，今天都不用再问就回“今天都好”，不做就回“不要”。';

/** Without a model: what the card itself says, plainly. */
export function plainApprovalExplanation(pending: { detail: string; irreversible?: boolean; title: string }) {
  const detail = pending.detail.replace(/\s+/gu, ' ').trim().slice(0, 300);
  return [
    `还有一步等你确认：${pending.title}。`,
    detail && detail !== pending.title ? `具体是：${detail}` : '',
    pending.irreversible ? '这一步做了就撤不回来，所以先问你。' : '这一步会动到电脑上的东西，所以先问你；做错了一般还能改回来。',
    HOW_TO_ANSWER,
  ].filter(Boolean).join('');
}

/** What she is told about the waiting card and what to do with the user's words. */
export function sideTalkInstruction(pending: { detail: string; irreversible?: boolean; title: string }, said: string, spoken = false) {
  return [
    '（系统说明，不要念出来：你正在帮用户做一件事，做到一步停下来等用户确认，确认卡还开着：',
    `标题：${pending.title}`,
    `内容：${pending.detail.slice(0, 1200)}`,
    `能不能撤回：${pending.irreversible ? '不能撤回' : '一般可以改回来'}`,
    '用户这句话不是在回答确认卡。照你平时的样子回他：',
    '- 他问的是这张确认卡（是什么、为什么、安不安全、会怎样），就用大白话讲清楚这一步具体做什么、为什么要先问他、有没有风险；只根据卡片内容说，不要编。',
    '- 他说的是别的事、问别的问题，就正常回答他。',
    '- 他要你去做一件新的事，告诉他等这一步确认完就去做。你现在用不了工具，不要说已经做了，也不要假装去做。',
    '- 不要替他决定，不要说“我就当你同意了”。',
    `- 最后一句提醒他还有这一步在等他确认（说清是哪一步），以及怎么回答：${HOW_TO_ANSWER}`,
    '）',
    `用户说：${said}`,
    // Last, or a persona with long replies wins over it (it said 300 characters aloud).
    spoken ? '（系统说明：他是用嘴问的，你的回答会直接念出来。这一次只说一到两句，总共不超过 60 个字，不写动作和神态描写，不念命令、路径、代码；提醒他说“好”或“不要”就行。）' : '',
  ].filter(Boolean).join('\n');
}

/**
 * Her reply to anything said while a card waits (not a yes/no); null when no card waits.
 * Never stops or answers the card.
 */
export async function replyWhileApprovalWaits(config: PetConfig, said: string, attachments: ChatMessageImageAttachment[] = [], spoken = false) {
  const pending = findPendingApproval();
  if (!pending) return null;
  const state = desktopPetChatStore.getState();
  const slot = getDesktopPetSlot(config, state.activePetId);
  const history = buildScopedChatHistory(state.messages, 'single', state.activePetId).filter((message) => !message.agentLoopRun).slice(-8);
  // The model now and then answers with nothing: one more try before the plain explanation.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { getPetResponseStrict } = await import('../../services/geminiService');
      const reply = await getPetResponseStrict(
        history, sideTalkInstruction(pending, said, spoken), slot?.personality ?? config.personality,
        { ...settingsForPet(config.settings, state.activePetId), webSearchEnabled: false }, 'block', attachments, AbortSignal.timeout(45_000),
      );
      const text = String(reply ?? '').trim();
      if (text) return text;
    } catch {
      // tried again, then the plain explanation
    }
  }
  return plainApprovalExplanation(pending);
}
