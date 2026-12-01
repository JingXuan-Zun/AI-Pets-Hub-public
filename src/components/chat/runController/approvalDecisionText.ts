import { type ChatAgentApprovalDecision, type ChatMessage, type DesktopPetChatMode } from '../../../types';

export const AGENT_APPROVAL_DECISION_PUNCTUATION_PATTERN = /[\s,，.。!！?？、;；:："“”'‘’()[\]{}<>《》【】\-—_~～]+/gu;

export const AGENT_APPROVAL_APPROVE_TEXTS = new Set([
  'y',
  'yes',
  'ok',
  'okay',
  'approve',
  'approved',
  'confirm',
  'confirmed',
  'goahead',
  '可以',
  '可以了',
  '可以执行',
  '允许',
  '准了',
  '批准',
  '同意',
  '确认',
  '确认执行',
  '好',
  '好的',
  '好吧',
  '行',
  '行的',
  '没问题',
  '继续',
  '继续吧',
  '继续执行',
  '开始',
  '开始吧',
  '执行',
  '执行吧',
  '执行计划',
  '运行',
  '运行吧',
  '做吧',
  '去做吧',
  '处理吧',
  '整理吧',
  '打开吧',
  '关掉吧',
  '关闭吧',
  '移动吧',
  '保存吧',
  // Once only in the screen-watch / web-learning questions (one list since 12-01).
  '好啊',
  '好呀',
  '好嘞',
  '行啊',
  '可以的',
  '可以呀',
  '当然',
  '当然可以',
  '去吧',
  '去呀',
  '去吧去吧',
  '看吧',
  '你看吧',
  '看呗',
  '来吧',
  // Typed, so meant (the microphone keeps its own stricter list: voiceApproval.ts).
  '嗯',
  '嗯嗯',
]);

export const AGENT_APPROVAL_DENY_TEXTS = new Set([
  'n',
  'no',
  'deny',
  'cancel',
  'stop',
  '不',
  '不要',
  '不用',
  '不用了',
  '不行',
  '不可以',
  '别',
  '别动',
  '先别',
  '先别动',
  '先不要',
  '先不用',
  '取消',
  '拒绝',
  '停止',
  '停下',
  '停',
  '算了',
  '下次吧',
  '别去',
  '不去',
  '不想去',
  '别看',
  '不看',
  '不想',
  '改天吧',
  '改天',
  '没空',
  '不要执行',
  '别执行',
  '先别执行',
]);

export const AGENT_APPROVAL_APPROVE_PATTERN = /^(?:(?:就)?(?:按|照)?(?:这个|这样|刚才|刚刚|计划)?(?:做|执行|运行|开始|继续|处理|整理|打开|关闭|关掉|移动|保存|改)(?:吧|呀|啦|了)?|(?:就)?(?:按|照)(?:这个|这样|刚才的计划|刚刚的计划|计划)(?:做|执行|来|处理)(?:吧|呀|啦)?|(?:goahead|approved?|confirm(?:ed)?|yes|ok|okay))$/iu;

export const AGENT_APPROVAL_DENY_PATTERN = /^(?:不(?:要|用|行|可以)?|别|先别|取消|拒绝|停止|停下|停|算了|别动|不要执行|别执行|先不要|先不用|先别执行|no|cancel|deny|stop)(?:了|吧|啦)?$/iu;

export function normalizeAgentApprovalDecisionText(text: string) {
  return text
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^\/\s*(?:agent|助手|智能体|代理)\s*/iu, '')
    .replace(AGENT_APPROVAL_DECISION_PUNCTUATION_PATTERN, '');
}

/**
 * Yes to this step and to everyday steps for the rest of today ("今天都允许" on the card); typed,
 * spoken or sent from QQ / WeChat. “都好”“别问了” and the like mean the same: there used to be a
 * separate “这次都允许” (rest of this task only), dropped 2026-11-03 as a duplicate.
 */
export const AGENT_APPROVAL_APPROVE_DAY_TEXTS = new Set([
  '今天都允许', '今天都同意', '今天都可以', '今天都行', '今天都好', '今天不用问了', '今天不用再问了', '今天别问了', '今天都去做', '今天都放行',
  '都同意', '全部同意', '都允许', '全部允许', '都可以', '都行', '都好', '这次都允许', '这次都同意', '后面都同意', '不用再问了', '不用问了', '别问了', '都去做',
]);

export function resolveAgentApprovalDecisionFromText(text: string): ChatAgentApprovalDecision | null {
  const normalizedText = normalizeAgentApprovalDecisionText(text);
  if (!normalizedText || normalizedText.length > 18) {
    return null;
  }

  if (AGENT_APPROVAL_APPROVE_DAY_TEXTS.has(normalizedText.replace(/[吧啊呀呢哦嘛的]+$/u, ''))) {
    return 'approve-day';
  }

  if (AGENT_APPROVAL_DENY_TEXTS.has(normalizedText) || AGENT_APPROVAL_DENY_PATTERN.test(normalizedText)) {
    return 'deny';
  }

  if (AGENT_APPROVAL_APPROVE_TEXTS.has(normalizedText) || AGENT_APPROVAL_APPROVE_PATTERN.test(normalizedText)) {
    return 'approve';
  }

  return null;
}

export function findLatestPendingAgentApprovalMessage(
  messages: ChatMessage[],
  options: {
    activePetId?: string | null;
    chatMode?: DesktopPetChatMode | null;
  } = {},
) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message?.id || message.agentApproval?.status !== 'pending') {
      continue;
    }

    if (options.chatMode && message.chatMode && message.chatMode !== options.chatMode) {
      continue;
    }

    if (options.chatMode === 'single' && message.petId === null) {
      continue;
    }

    if (options.activePetId && message.petId && message.petId !== options.activePetId) {
      continue;
    }

    return message;
  }

  return null;
}
