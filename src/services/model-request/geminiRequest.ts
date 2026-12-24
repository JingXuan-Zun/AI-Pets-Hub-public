import { CONVERSATION_TOOL_RULES, type ConversationToolTurn } from '../../agent/conversation/conversationToolTypes';
import { applyGeminiModelRequestParams } from '../../modelProviderSettings';
import { formatLocalNow } from '../../productivity/productivityTime';
import type { ChatMessage, ChatMessageImageAttachment, PetConfig, PetPersonality } from '../../types';
import { getGeminiClient } from '../geminiClient';
import { buildChatMessagePromptText, buildHistoryMessagePromptText, normalizeChatImageAttachments } from '../geminiPromptService';
import { buildGeminiFunctionDeclarations, buildGeminiToolContents, readGeminiFunctionCalls } from '../geminiToolTurn';

// One request to Gemini: whole answer or streamed.

function parseChatImageAttachmentDataUrl(attachment: ChatMessageImageAttachment) {
  const match = attachment.dataUrl.match(/^data:([^;,]+);base64,(.+)$/u);
  if (!match) {
    return null;
  }

  return {
    data: match[2],
    mimeType: attachment.mimeType || match[1] || 'image/png',
  };
}

function buildGeminiMessageParts(
  text: string,
  attachments: ChatMessageImageAttachment[] = [],
  includeImages = false,
) {
  const imageAttachments = includeImages ? normalizeChatImageAttachments(attachments) : [];
  const promptText = buildChatMessagePromptText(
    text,
    imageAttachments,
    '请看这张图片。',
  );
  const parts: Array<Record<string, unknown>> = [];

  if (promptText) {
    parts.push({ text: promptText });
  }

  if (includeImages) {
    imageAttachments.forEach((attachment) => {
      const parsedAttachment = parseChatImageAttachmentDataUrl(attachment);
      if (!parsedAttachment) {
        return;
      }

      parts.push({
        inlineData: {
          data: parsedAttachment.data,
          mimeType: parsedAttachment.mimeType,
        },
      });
    });
  }

  return parts.length > 0 ? parts : [{ text: text || '请继续。' }];
}

function buildGeminiHistoryContent(message: ChatMessage) {
  return {
    role: message.role,
    parts: buildGeminiMessageParts(buildHistoryMessagePromptText(message)),
  };
}

export async function requestGeminiResponse(
  history: ChatMessage[],
  userInput: string,
  systemInstruction: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal | null,
  maxTokensOverride?: number,
) {
  const aiClient = await getGeminiClient(settings.geminiApiKey, settings.geminiApiUrl);
  const config: Record<string, unknown> = {
    systemInstruction,
  };
  applyGeminiModelRequestParams(config, settings);
  if (signal) config.abortSignal = signal;
  if (Number.isFinite(maxTokensOverride) && Number(maxTokensOverride) > 0) {
    config.maxOutputTokens = Math.floor(Number(maxTokensOverride));
  }

  if (
    settings.webSearchEnabled
    && settings.llmProvider === 'gemini'
    && settings.webSearchProvider === 'gemini'
  ) {
    config.tools = [{ googleSearch: {} }];
  }

  void personality;

  const result = await aiClient.models.generateContent({
    model: settings.llmModel,
    config,
    contents: [
      ...history.map((msg) => buildGeminiHistoryContent(msg)),
      {
        role: 'user',
        parts: buildGeminiMessageParts(userInput, userAttachments, true),
      },
    ],
  });

  return result.text;
}

export async function* requestGeminiResponseStream(
  history: ChatMessage[],
  userInput: string,
  systemInstruction: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal,
  maxTokensOverride?: number,
  toolTurn?: ConversationToolTurn,
) {
  const aiClient = await getGeminiClient(settings.geminiApiKey, settings.geminiApiUrl);
  const withTools = Boolean(toolTurn?.tools.length);
  const config: Record<string, unknown> = {
    systemInstruction: withTools ? `${systemInstruction}\n\n${CONVERSATION_TOOL_RULES}\n现在是 ${formatLocalNow(Date.now())}。${toolTurn?.context ? `\n${toolTurn.context}` : ''}` : systemInstruction,
  };
  applyGeminiModelRequestParams(config, settings);
  if (signal) config.abortSignal = signal;
  if (maxTokensOverride) config.maxOutputTokens = maxTokensOverride;

  if (toolTurn && withTools) {
    // Function calling replaces built-in Google Search here; the loop has its own web_search tool.
    config.tools = buildGeminiFunctionDeclarations(toolTurn.tools);
  } else if (
    settings.webSearchEnabled
    && settings.llmProvider === 'gemini'
    && settings.webSearchProvider === 'gemini'
  ) {
    config.tools = [{ googleSearch: {} }];
  }

  void personality;

  const response = await aiClient.models.generateContentStream({
    model: settings.llmModel,
    config,
    contents: [
      ...history.map((msg) => buildGeminiHistoryContent(msg)),
      {
        role: 'user',
        parts: buildGeminiMessageParts(userInput, userAttachments, true),
      },
      ...(toolTurn ? buildGeminiToolContents(toolTurn.extraMessages) : []),
    ],
  });

  for await (const chunk of response) {
    if (toolTurn) toolTurn.sink.toolCalls.push(...readGeminiFunctionCalls(chunk, toolTurn.sink.toolCalls.length));
    const text = typeof chunk?.text === 'string' ? chunk.text : '';
    if (text) {
      yield text;
    }
  }
}
