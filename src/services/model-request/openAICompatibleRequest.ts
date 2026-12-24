import { CONVERSATION_TOOL_RULES, type ConversationToolTurn } from '../../agent/conversation/conversationToolTypes';
import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import { normalizeOpenAICompatibleUrl, resolveModelRequestParams } from '../../modelProviderSettings';
import { formatLocalNow } from '../../productivity/productivityTime';
import type { ChatMessage, ChatMessageImageAttachment, PetConfig } from '../../types';
import { buildChatMessagePromptText, buildHistoryMessagePromptText, normalizeChatImageAttachments } from '../geminiPromptService';
import { requestModelFetch } from '../modelTransport';
import { extractOpenAICompatibleText, summarizeOpenAICompatibleResponse } from '../openAICompatibleResponseText';
import { readOpenAITextStream } from '../openAITextStream';
import { noteQuickReplyRefusal, quickBackgroundParams, quickReplyParams } from '../quickReplyThinking';

// One request to an OpenAI-compatible model: whole answer or streamed.

function mapOpenAICompatibleRole(role: ChatMessage['role']) {
  return role === 'model' ? 'assistant' : 'user';
}

function buildOpenAICompatibleMessageContent(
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

  if (imageAttachments.length === 0) {
    return promptText || text;
  }

  return [
    { type: 'text', text: promptText || '请看这张图片。' },
    ...imageAttachments.map((attachment) => ({
      type: 'image_url',
      image_url: {
        url: attachment.dataUrl,
      },
    })),
  ];
}

/**
 * Thinking models count their thinking in max_tokens: with the old small caps (400–1600) a
 * DeepSeek call spent the whole budget thinking (finishReason: length) and returned no answer,
 * so cognition updates, memory extraction and memory proposals failed quietly (found 11-19).
 * The cap is a ceiling only: short answers still stop early and cost the same.
 */
export const BACKGROUND_MIN_MAX_TOKENS = 4000;

function resolveCognitionRequestParams(settings: PetConfig['settings'], maxTokensOverride?: number) {
  const params = resolveModelRequestParams(settings);
  return Number.isFinite(maxTokensOverride) && Number(maxTokensOverride) > 0
    ? { ...params, max_tokens: Math.max(Math.floor(Number(maxTokensOverride)), BACKGROUND_MIN_MAX_TOKENS) }
    : params;
}

export async function requestOpenAICompatibleResponse(
  history: ChatMessage[],
  userInput: string,
  systemInstruction: string,
  settings: PetConfig['settings'],
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal | null,
  allowReasoningContentFallback = false,
  includeReasoningContentWhenPresent = false,
  maxTokensOverride?: number,
  quick?: boolean,
) {
  if (!settings.customApiUrl.trim()) {
    throw new Error('还没有填写 OpenAI 兼容接口地址。');
  }

  if (!settings.customModelName.trim()) {
    throw new Error('还没有填写模型名称。');
  }

  const endpoint = normalizeOpenAICompatibleUrl(settings.customApiUrl);
  const requestParams = resolveCognitionRequestParams(settings, maxTokensOverride);

  const send = (extraParams: Record<string, unknown>) => requestModelFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      ...requestParams,
      ...extraParams,
      model: settings.customModelName.trim(),
      messages: [
        { role: 'system', content: systemInstruction },
        ...history.map((msg) => ({
          role: mapOpenAICompatibleRole(msg.role),
          content: buildOpenAICompatibleMessageContent(buildHistoryMessagePromptText(msg)),
        })),
        {
          role: 'user',
          content: buildOpenAICompatibleMessageContent(userInput, userAttachments, true),
        },
      ],
      stream: false,
    }),
    signal: signal ?? undefined,
  }, settings.customApiKey);
  const quickParams = quickBackgroundParams(quick, settings, requestParams);
  let response = await send(quickParams);
  if (!response.ok && noteQuickReplyRefusal(response.status, quickParams, settings)) response = await send({});

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenAI 兼容接口请求失败 (${response.status})：${errorText || response.statusText}`);
  }

  const payload = await response.json();
  const text = extractOpenAICompatibleText(payload, {
    allowReasoningContentFallback,
    includeReasoningContentWhenPresent,
  });

  if (!text) {
    pushFrontendRuntimeLog(
      '设置窗/兼容模型响应',
      '接口成功但没有可用文本',
      summarizeOpenAICompatibleResponse(payload),
    );
    throw new Error('接口返回成功，但没有读取到可用的回复文本。');
  }

  return text;
}

export async function* requestOpenAICompatibleResponseStream(
  history: ChatMessage[],
  userInput: string,
  systemInstruction: string,
  settings: PetConfig['settings'],
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal,
  maxTokensOverride?: number,
  toolTurn?: ConversationToolTurn,
  turnContext = '',
) {
  if (!settings.customApiUrl.trim() || !settings.customModelName.trim()) throw new Error('请先配置模型名称和接口地址。');
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const timeout = setTimeout(() => controller.abort(new Error('流式请求超时，请重试。')), 300_000);
  try {
    const requestParams = resolveCognitionRequestParams(settings, maxTokensOverride);
    const send = (extraParams: Record<string, unknown>) => requestModelFetch(normalizeOpenAICompatibleUrl(settings.customApiUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ ...requestParams, ...extraParams,
        model: settings.customModelName.trim(), stream: true,
        // Token use per request (incl. cache hits) comes back in the last chunk.
        stream_options: { include_usage: true },
        messages: [{ role: 'system', content: systemInstruction },
          ...history.map((msg) => ({ role: mapOpenAICompatibleRole(msg.role), content: buildOpenAICompatibleMessageContent(buildHistoryMessagePromptText(msg)) })),
          // What changes every turn comes after the history, so the persona and the history
          // before it stay one cacheable prefix.
          ...(turnContext ? [{ role: 'system', content: turnContext }] : []),
          // Right before the user message so it outweighs the persona's habit of acting things out.
          ...(toolTurn?.tools.length ? [{ role: 'system', content: `${CONVERSATION_TOOL_RULES}\n现在是 ${formatLocalNow(Date.now())}。${toolTurn.context ? `\n${toolTurn.context}` : ''}` }] : []),
          { role: 'user', content: buildOpenAICompatibleMessageContent(userInput, userAttachments, true) },
          ...(toolTurn?.extraMessages ?? [])],
        ...(toolTurn?.tools.length ? { tools: toolTurn.tools } : {}),
      }),
      signal: combined,
    }, settings.customApiKey);
    // Small talk answers without thinking first (quickReplyThinking.ts).
    const quickParams = quickReplyParams(toolTurn?.quick, settings, requestParams);
    let response = await send(quickParams);
    if (!response.ok && noteQuickReplyRefusal(response.status, quickParams, settings)) response = await send({});
    yield* readOpenAITextStream(response, toolTurn?.sink);
  } finally { clearTimeout(timeout); controller.abort(); }
}
