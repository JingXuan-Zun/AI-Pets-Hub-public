import type { ChatMessageImageAttachment, PetConfig } from '../../types';
import { summarizeAgentVisualSnapshot } from '../agentVisualSnapshotService';
import { normalizeChatImageAttachments } from '../geminiPromptService';

// Pictures in a chat message: described by the vision model, or sent to the chat model itself.

async function buildChatImageVisionPromptAttachment(options: {
  attachment: ChatMessageImageAttachment;
  index: number;
  settings: PetConfig['settings'];
  userInput: string;
}) {
  const {
    attachment,
    index,
    settings,
    userInput,
  } = options;
  const question = userInput.trim() || '请描述这张用户在聊天中发送的图片。';
  const summary = await summarizeAgentVisualSnapshot({
    imageDataUrl: attachment.dataUrl,
    question,
    settings,
    sourceLabel: `chat image ${index + 1}: ${attachment.name}`,
  });

  return [
    `图片 ${index + 1}${attachment.name ? `（${attachment.name}）` : ''}：`,
    summary,
  ].join('\n');
}

export async function buildChatImageVisionPrompt(options: {
  attachments: ChatMessageImageAttachment[];
  settings: PetConfig['settings'];
  userInput: string;
}) {
  const imageAttachments = normalizeChatImageAttachments(options.attachments);
  if (imageAttachments.length === 0) {
    return '';
  }

  try {
    const summaries = await Promise.all(
      imageAttachments.map((attachment, index) => buildChatImageVisionPromptAttachment({
        attachment,
        index,
        settings: options.settings,
        userInput: options.userInput,
      })),
    );

    return [
      '用户本轮聊天发送了图片。以下是已配置视觉模型对图片内容的观察摘要，请把它当作图片证据来回答用户：',
      ...summaries,
      '如果摘要里有不确定信息，回答时也要保留不确定性，不要编造图片里没有的内容。',
    ].join('\n\n');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`聊天图片视觉分析失败：${message}`);
  }
}

export function buildVisionEnrichedUserInput(userInput: string, imageVisionPrompt: string) {
  if (!imageVisionPrompt.trim()) {
    return userInput;
  }

  return [
    userInput.trim() || '请看这张图片。',
    imageVisionPrompt,
  ].filter(Boolean).join('\n\n');
}

export function shouldSendAttachmentsToChatModel(settings: PetConfig['settings']) {
  return settings.llmProvider === 'gemini'
    || Boolean(settings.customModelCapabilities?.image);
}
