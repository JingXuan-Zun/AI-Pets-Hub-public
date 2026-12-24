import type { ChatMessage, ChatMessageImageAttachment } from '../../types';
import { normalizePromptSnippet } from './promptText';

// The chat history as the model gets it.

// Keep enough complete turns for follow-up questions after a detailed reply.
// The user-facing memory-depth setting is token based, while this lightweight
// guard uses characters; the multiplier leaves room for Chinese and mixed text.
const PROMPT_HISTORY_MIN_MESSAGE_COUNT = 10;
const PROMPT_HISTORY_MAX_MESSAGE_COUNT = 100;
const PROMPT_HISTORY_CHAR_BUDGET_FLOOR = 4096;
const PROMPT_HISTORY_CHAR_BUDGET_CEILING = 65536;
const PROMPT_HISTORY_CHARS_PER_MEMORY_TOKEN = 2;
// Old messages are dropped this many at a time (see limitHistoryForPrompt).
const PROMPT_HISTORY_TRIM_STEP = 20;

export function normalizeChatImageAttachments(attachments?: ChatMessageImageAttachment[] | null) {
  return (Array.isArray(attachments) ? attachments : [])
    .filter((attachment): attachment is ChatMessageImageAttachment => (
      attachment?.kind === 'image'
      && typeof attachment.dataUrl === 'string'
      && attachment.dataUrl.startsWith('data:image/')
    ));
}

function buildChatImageAttachmentSummary(attachments?: ChatMessageImageAttachment[] | null) {
  const imageAttachments = normalizeChatImageAttachments(attachments);
  if (imageAttachments.length === 0) {
    return '';
  }

  const names = imageAttachments
    .map((attachment) => attachment.name.trim())
    .filter(Boolean)
    .slice(0, 3);
  const countText = imageAttachments.length === 1
    ? '用户发送了一张图片'
    : `用户发送了 ${imageAttachments.length} 张图片`;
  const nameText = names.length ? `：${names.join('、')}` : '';

  return `${countText}${nameText}。`;
}

export function buildChatMessagePromptText(
  text: string,
  attachments?: ChatMessageImageAttachment[] | null,
  fallbackText = '',
) {
  const normalizedText = text.trim();
  const attachmentSummary = buildChatImageAttachmentSummary(attachments);
  const baseText = normalizedText || (attachmentSummary ? fallbackText : '');

  return [
    baseText,
    attachmentSummary,
  ].filter(Boolean).join('\n');
}

export function buildHistoryMessagePromptText(message: ChatMessage) {
  return buildChatMessagePromptText(message.text, message.attachments);
}

export function limitHistoryForPrompt(history: ChatMessage[], memoryDepth: number) {
  const normalizedHistory = history.filter((message) => normalizePromptSnippet(buildHistoryMessagePromptText(message)).length > 0);
  if (normalizedHistory.length <= PROMPT_HISTORY_MIN_MESSAGE_COUNT) {
    return normalizedHistory;
  }

  const charBudget = Math.max(
    PROMPT_HISTORY_CHAR_BUDGET_FLOOR,
    Math.min(
      PROMPT_HISTORY_CHAR_BUDGET_CEILING,
      Math.round((Number.isFinite(memoryDepth) ? memoryDepth : 8192) * PROMPT_HISTORY_CHARS_PER_MEMORY_TOKEN),
    ),
  );

  const keptMessages: ChatMessage[] = [];
  let currentCost = 0;

  for (let index = normalizedHistory.length - 1; index >= 0; index -= 1) {
    const message = normalizedHistory[index];
    const messageCost = normalizePromptSnippet(buildHistoryMessagePromptText(message)).length + 24;
    const reachedMinimum = keptMessages.length >= PROMPT_HISTORY_MIN_MESSAGE_COUNT;
    const reachedMaximum = keptMessages.length >= PROMPT_HISTORY_MAX_MESSAGE_COUNT;
    const wouldExceedBudget = currentCost + messageCost > charBudget;

    if (reachedMinimum && (reachedMaximum || wouldExceedBudget)) {
      break;
    }

    keptMessages.push(message);
    currentCost += messageCost;
  }

  // Dropping exactly one old message per turn changed the start of the history every turn, so
  // none of it could come from the provider's prompt cache. The window instead starts at a
  // multiple of PROMPT_HISTORY_TRIM_STEP (counted from the oldest message): the same first
  // message for about that many turns, then one bigger jump.
  const firstKept = normalizedHistory.length - keptMessages.length;
  if (firstKept === 0) return keptMessages.reverse();
  const alignedStart = Math.min(
    normalizedHistory.length - PROMPT_HISTORY_MIN_MESSAGE_COUNT,
    Math.ceil(firstKept / PROMPT_HISTORY_TRIM_STEP) * PROMPT_HISTORY_TRIM_STEP,
  );
  return normalizedHistory.slice(Math.max(firstKept, alignedStart));
}
