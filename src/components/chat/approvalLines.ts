import { getDesktopPetSlot } from '../../multiPetRoster';
import { formatQqApprovalQuestion } from '../../phone-channel/phoneReplyRelay';
import { settingsForPet } from '../../settings/apiProfiles';
import type { ChatAgentApprovalDecision, PetConfig } from '../../types';
import { HOW_TO_ANSWER } from './approvalExplain';

// What she says on the phone around a confirmation card (user, 12-01: "权限卡的时候角色回复的就是
// 写死的文本"): the question and her answer to the user's yes / no are said in her own words from
// her persona; the fixed sentences are only the fallback when the model does not answer.

const LINE_TIMEOUT_MS = 20_000;

async function sayInCharacter(config: PetConfig, petId: string | null, instruction: string) {
  const personality = (petId ? getDesktopPetSlot(config, petId)?.personality : null) ?? config.personality;
  // The model now and then answers with nothing: one more try before the fixed sentence.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { getPetResponseStrict } = await import('../../services/geminiService');
      const reply = String(await getPetResponseStrict([], instruction, personality, { ...settingsForPet(config.settings, petId), webSearchEnabled: false }, 'block', [], AbortSignal.timeout(LINE_TIMEOUT_MS)) ?? '').trim();
      if (reply) return reply;
    } catch {
      // tried again below, then the fixed sentence
    }
  }
  return '';
}

const NOT_A_USER_MESSAGE = '（系统说明，不要念出来：这是你自己要对用户说的话，不是用户发来的消息。用户在手机上和你聊，看不到电脑上的确认卡。不要提系统、工具、卡片这些词。）';

/** Asking on the phone whether she may take the step. */
export async function composeApprovalQuestion(config: PetConfig, petId: string | null, approval: { detail?: string; irreversible?: boolean; title: string }) {
  const line = await sayInCharacter(config, petId, [
    NOT_A_USER_MESSAGE,
    `你在帮用户做事，下一步需要他同意才能做：${approval.title}`,
    approval.detail ? `具体：${approval.detail.slice(0, 600)}` : '',
    approval.irreversible ? '这一步做了就撤不回来。' : '',
    '用你平时的语气，一两句话问他能不能做这一步，说清楚是哪一步。',
    approval.irreversible
      ? '最后告诉他：要做就回“好”，不做就回“不要”。（这一步不能“今天都好”。）'
      : `最后告诉他怎么回答：${HOW_TO_ANSWER}`,
  ].filter(Boolean).join('\n'));
  return line || formatQqApprovalQuestion(approval.title, approval.irreversible);
}

const FIXED_ACK: Record<ChatAgentApprovalDecision, string> = {
  approve: '好，这就去做。',
  'approve-day': '好，今天的操作都不再问你了（发送、删除、付款这类还会问）。',
  deny: '好，这一步不做了。',
};

/** Her answer once the user said yes / yes for today / no on the phone. */
export async function composeApprovalAck(config: PetConfig, petId: string | null, decision: ChatAgentApprovalDecision, title = '') {
  const meaning = decision === 'deny'
    ? '用户说不要，这一步不做了。'
    : decision === 'approve-day'
      ? '用户同意了，而且今天剩下的操作都不用再问他（发送、删除、付款这类还是会问）。你这就去做。'
      : '用户同意了，你这就去做。';
  const line = await sayInCharacter(config, petId, [
    NOT_A_USER_MESSAGE,
    title ? `刚才问他的是：${title}` : '',
    meaning,
    '用你平时的语气回一句短短的话。不要说已经做完了，你才刚开始做。',
  ].filter(Boolean).join('\n'));
  return line || FIXED_ACK[decision];
}
