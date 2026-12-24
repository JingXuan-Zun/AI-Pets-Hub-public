import type { ConversationToolTurn } from '../agent/conversation/conversationToolTypes';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { notePetModelFallback, notePetModelWorking } from '../settings/petModelHealth';
import type { ChatMessage, ChatMessageImageAttachment, PetAutoSpeechTrigger, PetConfig, PetPersonality } from '../types';
import {
  buildCharacterReplyStableInstruction,
  buildCharacterReplySystemInstruction,
  buildCharacterReplyTurnContext,
  buildPersonaBeginDialogMessages,
  limitHistoryForPrompt,
  resolveRoleKnowledgeAttachment,
} from './geminiPromptService';
import { type BrowserSearchMode, buildExternalWebSearchInstruction } from './geminiWebSearchService';
import { nextModelRetryDelay, waitBeforeRetry } from './modelRetryPolicy';
import { buildTriggeredSpeechPrompt } from './triggeredSpeechPrompt';
import {
  buildChatImageVisionPrompt,
  buildVisionEnrichedUserInput,
  shouldSendAttachmentsToChatModel,
} from './model-request/chatImageVision';
import { requestGeminiResponse, requestGeminiResponseStream } from './model-request/geminiRequest';
import { requestOpenAICompatibleResponse, requestOpenAICompatibleResponseStream } from './model-request/openAICompatibleRequest';

// Her replies: which prompt goes to which model, retries, and the fall-back to the global model.
// The requests themselves are in src/services/model-request/.

export { BACKGROUND_MIN_MAX_TOKENS } from './model-request/openAICompatibleRequest';
export { getConfiguredCognitionResponse, getConfiguredTextResponseStream, getAgentPlannerResponse } from './model-request/backgroundTextRequest';

export {
  analyzeAgentGameSnapshot,
  summarizeAgentVisualSnapshot,
  type AgentVisualSnapshotSummaryOptions,
} from './agentVisualSnapshotService';
export {
  buildExternalWebSearchInstruction,
  buildWebSearchQuery,
  shouldUseExternalWebSearch,
  type BrowserSearchMode,
  type ExternalWebSearchSource,
} from './geminiWebSearchService';
export {
  buildCharacterReplySystemInstruction,
  buildPersonaBeginDialogMessages,
  resolveRoleKnowledgeAttachment,
} from './geminiPromptService';

async function requestPetResponseInternal(
  history: ChatMessage[],
  userInput: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  browserSearchMode: BrowserSearchMode = 'allow',
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal | null,
) {
  const imageVisionPrompt = await buildChatImageVisionPrompt({
    attachments: userAttachments,
    settings,
    userInput,
  });
  const modelUserInput = buildVisionEnrichedUserInput(userInput, imageVisionPrompt);
  const roleKnowledgeAttachment = resolveRoleKnowledgeAttachment(personality, userInput);
  pushFrontendRuntimeLog('角色知识库', roleKnowledgeAttachment
    ? `角色知识库已挂接：${roleKnowledgeAttachment.triggerReason}`
    : '角色知识库未挂接', {
    petName: personality.name,
    knowledgeBaseLength: personality.knowledgeBase.trim().length,
    matchCount: roleKnowledgeAttachment?.matchCount ?? 0,
    strongMatchCount: roleKnowledgeAttachment?.strongMatchCount ?? 0,
    selectedChunkCount: roleKnowledgeAttachment?.selectedChunkCount ?? 0,
    totalContentLength: roleKnowledgeAttachment?.totalContentLength ?? personality.knowledgeBase.trim().length,
  });

  const systemInstruction = buildCharacterReplySystemInstruction(personality, settings, history, userInput);
  const customWebSearchInstruction = await buildExternalWebSearchInstruction(
    userInput,
    personality,
    settings,
    browserSearchMode,
  );
  const enrichedSystemInstruction = [
    systemInstruction,
    customWebSearchInstruction,
  ].filter(Boolean).join('\n\n');
  const promptHistory = [
    ...buildPersonaBeginDialogMessages(personality),
    ...limitHistoryForPrompt(history, settings.memoryDepth),
  ];
  const chatModelAttachments = shouldSendAttachmentsToChatModel(settings) ? userAttachments : [];

  if (settings.llmProvider === 'openai') {
    return requestOpenAICompatibleResponse(
      promptHistory,
      modelUserInput,
      enrichedSystemInstruction,
      settings,
      chatModelAttachments,
      signal,
    );
  }

  return requestGeminiResponse(
    promptHistory,
    modelUserInput,
    enrichedSystemInstruction,
    personality,
    settings,
    chatModelAttachments,
    signal,
  );
}

async function* requestPetResponseStreamInternal(
  history: ChatMessage[],
  userInput: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  browserSearchMode: BrowserSearchMode = 'allow',
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal,
  toolTurn?: ConversationToolTurn,
) {
  const imageVisionPrompt = await buildChatImageVisionPrompt({
    attachments: userAttachments,
    settings,
    userInput,
  });
  const modelUserInput = buildVisionEnrichedUserInput(userInput, imageVisionPrompt);
  const roleKnowledgeAttachment = resolveRoleKnowledgeAttachment(personality, userInput);
  pushFrontendRuntimeLog('角色知识库', roleKnowledgeAttachment
    ? `角色知识库已挂接：${roleKnowledgeAttachment.triggerReason}`
    : '角色知识库未挂接', {
    petName: personality.name,
    knowledgeBaseLength: personality.knowledgeBase.trim().length,
    matchCount: roleKnowledgeAttachment?.matchCount ?? 0,
    strongMatchCount: roleKnowledgeAttachment?.strongMatchCount ?? 0,
    selectedChunkCount: roleKnowledgeAttachment?.selectedChunkCount ?? 0,
    totalContentLength: roleKnowledgeAttachment?.totalContentLength ?? personality.knowledgeBase.trim().length,
  });

  const systemInstruction = buildCharacterReplySystemInstruction(personality, settings, history, userInput);
  // Audit 12-01 item 6: with her tools she has web_search and decides herself whether to search;
  // the keyword pre-search only guessed (and ran again on every tool round). A forced search and
  // replies without tools (family chats) keep it.
  const hasWebSearchTool = Boolean(toolTurn?.tools.some((tool) => (tool as { function?: { name?: string } }).function?.name === 'web_search'));
  const customWebSearchInstruction = hasWebSearchTool && browserSearchMode !== 'force'
    ? ''
    : await buildExternalWebSearchInstruction(
      userInput,
      personality,
      settings,
      browserSearchMode,
    );
  const enrichedSystemInstruction = [
    systemInstruction,
    customWebSearchInstruction,
  ].filter(Boolean).join('\n\n');
  const promptHistory = [
    ...buildPersonaBeginDialogMessages(personality),
    ...limitHistoryForPrompt(history, settings.memoryDepth),
  ];
  const chatModelAttachments = shouldSendAttachmentsToChatModel(settings) ? userAttachments : [];

  if (settings.llmProvider === 'openai') {
    // Stable persona first, per-turn context after the history (prompt caching, see
    // buildCharacterReplyStableInstruction).
    yield* requestOpenAICompatibleResponseStream(
      promptHistory,
      modelUserInput,
      buildCharacterReplyStableInstruction(personality, settings),
      settings,
      chatModelAttachments,
      signal,
      undefined,
      toolTurn,
      [buildCharacterReplyTurnContext(personality, settings, history, userInput), customWebSearchInstruction].filter(Boolean).join('\n\n'),
    );
    return;
  }

  yield* requestGeminiResponseStream(
    promptHistory,
    modelUserInput,
    enrichedSystemInstruction,
    personality,
    settings,
    chatModelAttachments,
    signal,
    undefined,
    toolTurn,
  );
}

export async function getPetTriggeredResponse(
  history: ChatMessage[],
  trigger: PetAutoSpeechTrigger,
  personality: PetPersonality,
  settings: PetConfig['settings'],
) {
  const prompt = buildTriggeredSpeechPrompt(trigger, personality);
  const response = await requestPetResponseInternal(history, prompt, personality, settings);

  return response.trim();
}

/**
 * Strict version of the normal chat request for internal flows that must be
 * able to distinguish a real model response from the chat error fallback.
 */
export async function getPetResponseStrict(
  history: ChatMessage[],
  userInput: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  browserSearchMode: BrowserSearchMode = 'allow',
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal | null,
) {
  let response: string;
  try {
    response = await requestPetResponseInternal(history, userInput, personality, settings, browserSearchMode, userAttachments, signal);
  } catch (error) {
    // Her own model (settingsForPet) cannot be reached: the same words with the global model.
    if (!settings.petModelFallback || signal?.aborted) throw error;
    pushFrontendRuntimeLog('model', 'her own model failed; using the global model', { error: error instanceof Error ? error.message : String(error) });
    response = await requestPetResponseInternal(history, userInput, personality, settings.petModelFallback, browserSearchMode, userAttachments, signal);
    notePetModelFallback(settings.petModelInfo);
    return response.trim();
  }
  notePetModelWorking(settings.petModelInfo);

  return response.trim();
}

export async function* getPetResponseStream(
  history: ChatMessage[],
  userInput: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  browserSearchMode: BrowserSearchMode = 'allow',
  userAttachments: ChatMessageImageAttachment[] = [],
  signal?: AbortSignal,
  toolTurn?: ConversationToolTurn,
) {
  try {
    if (settings.chatStreamingEnabled === false && !toolTurn) {
      // Same as Strict, so her own model falls back to the global one here too.
      const response = await getPetResponseStrict(history, userInput, personality, settings, browserSearchMode, userAttachments, signal);
      if (!signal?.aborted && response) yield response;
      return;
    }
    // A failure before anything arrived is tried again: a passing one (network, 408, request-rate
    // 429, 5xx, a dropped stream such as DeepSeek's "模型响应读取失败") up to three times with a
    // growing pause, anything else once (modelRetryPolicy.ts). Tool calls collected by the failed
    // attempt are cleared first. Once text has been shown a retry would repeat it, so the error stands.
    let yielded = false;
    // Her own model (settingsForPet): no retries on it; the first failure before any text moves the
    // reply to the global model, which then gets the usual retries (user 12-08).
    let current = settings;
    for (let attempt = 1; ; attempt += 1) {
      try {
        for await (const chunk of requestPetResponseStreamInternal(history, userInput, personality, current, browserSearchMode, userAttachments, signal, toolTurn)) {
          yielded = true;
          yield chunk;
        }
        // Her own model answered: if it had been failing, the user hears it is back.
        if (current === settings) notePetModelWorking(settings.petModelInfo);
        return;
      } catch (error) {
        if (current.petModelFallback && !yielded && !signal?.aborted) {
          pushFrontendRuntimeLog('model', 'her own model failed; using the global model', { error: error instanceof Error ? error.message : String(error) });
          // The user hears once which model is talking now (petModelHealth.ts).
          notePetModelFallback(current.petModelInfo);
          current = current.petModelFallback;
          attempt = 0;
          if (toolTurn) toolTurn.sink.toolCalls.length = 0;
          continue;
        }
        const delay = signal?.aborted || yielded ? null : nextModelRetryDelay(error, attempt);
        if (delay === null) throw error;
        pushFrontendRuntimeLog('model', 'chat reply failed before any content; retrying', {
          attempt, delayMs: delay, error: error instanceof Error ? error.message : String(error),
        });
        if (toolTurn) toolTurn.sink.toolCalls.length = 0;
        try {
          await waitBeforeRetry(delay, signal);
        } catch {
          throw error;
        }
      }
    }
  } catch (error) {
    if (signal?.aborted) return;
    console.error('Chat API Error:', error);
    const customErrorMessage = personality.customErrorMessage.trim();
    if (customErrorMessage) {
      yield customErrorMessage;
      return;
    }

    yield error instanceof Error ? `聊天请求失败：${error.message}` : '聊天请求失败，请稍后再试。';
  }
}

export async function getPetResponse(
  history: ChatMessage[],
  userInput: string,
  personality: PetPersonality,
  settings: PetConfig['settings'],
  browserSearchMode: BrowserSearchMode = 'allow',
  userAttachments: ChatMessageImageAttachment[] = [],
) {
  let response = '';
  for await (const chunk of getPetResponseStream(history, userInput, personality, settings, browserSearchMode, userAttachments)) {
    response += chunk;
  }

  return response.trim();
}
