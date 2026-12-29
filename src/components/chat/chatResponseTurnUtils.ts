import { currentChatSessionId } from '../../chat-sessions/chatSessionRuntime';
import { MAIN_CHAT_SESSION_ID } from '../../chat-sessions/chatSessions';
import { personalityForSession, settingsForSession } from '../../chat-sessions/sessionMemory';
import { type SpeechMood } from '../../voice/speechMood';
import { describeStatusBoardFor, readStatusFacts } from '../../character-status/characterStatusBoard';
import { delegatedScopeFields } from './runController/chatDelegation';
import { settingsForPet } from '../../settings/apiProfiles';
import { describeCognitionForReply } from '../../character-cognition/characterCognitionRules';
import { describeLetBe } from '../../character-cognition/concernRaising';
import { readCharacterCognition } from '../../character-cognition/characterCognitionStore';
import { describeHandoffForReply } from '../../character-handoff/handoffRules';
import { readHandoffRecord } from '../../character-handoff/handoffStore';
import { growthNoteFor } from '../../character-growth/growthStore';
import { desktopPetChatStore } from '../../chatStore';
import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import { type ChatMessage, type ChatMessageImageAttachment, type DesktopPetChatMode, type PetConfig } from '../../types';
import { resolvePetModelMotionBindingsForModel } from '../../pet-runtime/content/petModelMotionBindings';
import {
  buildChatScopedPersonality,
  buildScopedChatHistory,
  resolveChatTargetSlots,
} from './multiPetChat';
import { annotateHistoryTimeline, readAppStartedAt } from './chatHistoryTimeline';
import { groupTaskNoteFor } from './group/task/groupTaskOrchestration';
import { buildCharacterAnimationToolInstruction } from './characterAnimationToolProtocol';
import { type GroupChatInteractionPlan } from './chatGroupInteractionPlanner';
import { stripGroupRoleSignalMarkers } from './group/role/groupRoleSignalProtocol';
import { extractReadySpeechSegments } from './streamingSpeechSegmentationUtils';
import { loadSingleChatNeuralContext } from './neuralPersonaSingleChatContext';
import { resolveChatInputPersonality } from '../../services/neuralPersonaChatContextAssembly';
import {
  createNeuralPersonaConfiguredModelDataPolicy,
  createNeuralPersonaConfiguredModelProviders,
} from '../../services/neuralPersonaConfiguredModelProvider';

async function resolveSingleChatNeuralContribution(options: {
  chatMode: DesktopPetChatMode;
  featureEnabled: boolean;
  promptText: string;
  roleId: string;
  settings: PetConfig['settings'];
  contestedNodeIds?: string[];
}) {
  const requestId = `single-chat:${options.roleId}:${Date.now()}`;
  const semantic = options.settings.neuralPersonaSemanticRetrievalEnabled
    ? {
      dataPolicy: createNeuralPersonaConfiguredModelDataPolicy(
        options.settings.neuralPersonaPrivateProviderDataConsent,
      ),
      provider: createNeuralPersonaConfiguredModelProviders({
        dataEgressConsent: options.settings.neuralPersonaProviderDataEgressConsent,
        settings: options.settings,
        timeoutMs: options.settings.neuralPersonaProviderTimeoutMs,
      }).semanticProvider,
    } : undefined;
  const result = await loadSingleChatNeuralContext({
    ...options,
    requestId,
    semantic,
  });
  pushFrontendRuntimeLog('神经人格', `单角色上下文：${result.status}`, {
    reason: result.status === 'neural' ? null : result.reason,
    roleId: options.roleId,
    semanticStatus: result.status === 'neural' ? result.semantic?.status ?? 'keyword' : null,
    selectedNodeCount: result.status === 'neural' ? result.trace.selectedNodeIds.length : 0,
  });
  return result.status === 'neural' ? result.contribution : null;
}

export type ChatResponseTargetSlot = ReturnType<typeof resolveChatTargetSlots>[number];

export async function requestPetResponseStream(options: {
  isCurrentRequest?: () => boolean;
  chatMode: import('../../types').DesktopPetChatMode;
  browserSearchMode?: 'allow' | 'block' | 'force';
  config: PetConfig;
  historyMessages: ChatMessage[];
  participantNames: string[];
  promptText: string;
  targetSlot: ChatResponseTargetSlot;
  /** Native tool calling for the conversation loop (OpenAI-compatible providers). */
  toolTurn?: import('../../agent/conversation/conversationToolTypes').ConversationToolTurn;
  userAttachments?: ChatMessageImageAttachment[];
}) {
  const { getPetResponseStream, resolveRoleKnowledgeAttachment } = await import('../../services/geminiService');
  const {
    browserSearchMode,
    chatMode,
    config,
    historyMessages,
    participantNames,
    promptText,
    targetSlot,
    userAttachments = [],
  } = options;
  const neuralContextContribution = await resolveSingleChatNeuralContribution({
    chatMode,
    featureEnabled: targetSlot.personality.neuralPersonaChatEnabled === true,
    promptText,
    roleId: targetSlot.id,
    settings: config.settings,
    // A rewrite waiting for approval: the old memory is contested until the user decides.
    contestedNodeIds: (config.neuralMemoryProposals ?? []).filter((proposal) => proposal.roleId === targetSlot.id && proposal.replacesNodeId).map((proposal) => proposal.replacesNodeId as string),
  });
  // In a side session she remembers main's past plus that session's own (sessionMemory.ts).
  const session = chatMode === 'single' ? currentChatSessionId(targetSlot.id) : MAIN_CHAT_SESSION_ID;
  const inputPersonality = resolveChatInputPersonality(
    personalityForSession(targetSlot.personality, session),
    neuralContextContribution,
  );
  const baseScopedPersonality = buildChatScopedPersonality(inputPersonality, chatMode, participantNames);
  const animationToolInstruction = buildCharacterAnimationToolInstruction(
    resolvePetModelMotionBindingsForModel(
      targetSlot.modelType,
      targetSlot.modelUrl,
      config.customModelPresets,
    ),
  );
  const scopedWithMotions = animationToolInstruction
    ? {
        ...baseScopedPersonality,
        systemInstruction: [
          baseScopedPersonality.systemInstruction.trim(),
          animationToolInstruction,
        ].filter(Boolean).join('\n\n'),
      }
    : baseScopedPersonality;
  // What is on her mind right now (only her own), when the cognition layer is on.
  const cognition = config.settings.lifeCompanion?.characterCognitionEnabled === false ? null : readCharacterCognition(targetSlot.id);
  const statusNote = config.settings.lifeCompanion?.crossChatAwarenessEnabled
    ? describeStatusBoardFor(targetSlot.id, readStatusFacts(), Date.now())
    : '';
  // Time marks in the history and how long it has been (yesterday's computer state is not today's).
  const timeline = annotateHistoryTimeline(buildScopedChatHistory(historyMessages, chatMode, targetSlot.id), {
    appStartedAt: readAppStartedAt(),
    now: Date.now(),
  });
  // Took over from another character; and (知识记忆人格) what she grew into this week.
  const handoffNote = chatMode === 'single' ? [describeHandoffForReply(readHandoffRecord(targetSlot.id), Date.now()), growthNoteFor(targetSlot.id)].filter(Boolean).join('\n\n') : '';
  // Her part in a group task now running (group/task/groupTaskOrchestration.ts).
  const groupTaskNote = chatMode === 'group' ? groupTaskNoteFor(targetSlot.id) : '';
  const herLastLine = [...timeline.messages].reverse().find((message) => message.role === 'model')?.text ?? '';
  // Close to the user's message: what she has raised already and is not to start again.
  const letBe = cognition && chatMode === 'single' ? describeLetBe(cognition, Date.now(), { herLastLine, userText: promptText }) : '';
  const innerNote = [timeline.note, cognition ? describeCognitionForReply(cognition, Date.now()) : '', statusNote, handoffNote, groupTaskNote, letBe].filter(Boolean).join('\n\n');
  const scopedPersonality = innerNote
    ? { ...scopedWithMotions, cognitionNote: innerNote }
    : scopedWithMotions;
  const roleKnowledgeAttachment = resolveRoleKnowledgeAttachment(scopedPersonality, promptText);

  pushFrontendRuntimeLog('角色知识库', roleKnowledgeAttachment
    ? `当前角色知识库已挂接：${roleKnowledgeAttachment.triggerReason}`
    : '当前角色知识库未挂接', {
    petId: targetSlot.id,
    petName: targetSlot.personality.name,
    chatMode,
    knowledgeBaseLength: targetSlot.personality.knowledgeBase.trim().length,
    matchCount: roleKnowledgeAttachment?.matchCount ?? 0,
    strongMatchCount: roleKnowledgeAttachment?.strongMatchCount ?? 0,
    selectedChunkCount: roleKnowledgeAttachment?.selectedChunkCount ?? 0,
    totalContentLength: roleKnowledgeAttachment?.totalContentLength ?? targetSlot.personality.knowledgeBase.trim().length,
  });

  return (async function* () {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (options.isCurrentRequest && !options.isCurrentRequest()) {
        // The loop must not read the cut-off round as "answered without tools" (= done).
        if (options.toolTurn) options.toolTurn.sink.interrupted = true;
        controller.abort();
      }
    }, 100);
    try {
    yield* getPetResponseStream(
    timeline.messages,
    promptText,
    scopedPersonality,
    // Her own chat model when she has one (settings/apiProfiles.ts settingsForPet).
    settingsForSession(settingsForPet(config.settings, targetSlot.id), session),
    browserSearchMode,
    userAttachments,
    controller.signal,
    options.toolTurn,
  );
    } finally { clearInterval(timer); controller.abort(); }
  })();
}

export function syncStreamingReplyMessage(options: {
  chatMode: DesktopPetChatMode;
  groupInteractionPlan?: GroupChatInteractionPlan;
  hasModelMessage: boolean;
  modelMessageId: string;
  nextChunk: string;
  responseText: string;
  targetSlot: ChatResponseTargetSlot;
}) {
  const {
    chatMode,
    groupInteractionPlan,
    hasModelMessage,
    modelMessageId,
    nextChunk,
    responseText,
    targetSlot,
  } = options;
  const visibleResponseText = chatMode === 'group'
    ? stripGroupRoleSignalMarkers(responseText)
    : responseText;

  if (!hasModelMessage) {
    desktopPetChatStore.addMessage({
      id: modelMessageId,
      role: 'model',
      text: visibleResponseText,
      chatMode,
      petId: targetSlot.id,
      petName: targetSlot.personality.name,
      ...delegatedScopeFields(targetSlot.id),
      replyToPetId: groupInteractionPlan?.replyToPetId ?? null,
      replyToPetName: groupInteractionPlan?.replyToPetName ?? null,
      replyToPetIds: groupInteractionPlan?.replyToPetIds ?? [],
      replyToPetNames: groupInteractionPlan?.replyToPetNames ?? [],
      groupInteractionKind: groupInteractionPlan?.groupInteractionKind,
      storyId: chatMode === 'story'
        ? desktopPetChatStore.getState().storySession?.definition.id ?? null
        : null,
    });
    pushFrontendRuntimeLog('chat', 'pet streaming reply started', {
      petId: targetSlot.id,
      petName: targetSlot.personality.name,
      chunkLength: nextChunk.length,
      totalLength: responseText.length,
    });
    return true;
  }

  desktopPetChatStore.updateMessageText(modelMessageId, visibleResponseText);
  pushFrontendRuntimeLog('chat', 'pet streaming reply updated', {
    petId: targetSlot.id,
    petName: targetSlot.personality.name,
    chunkLength: nextChunk.length,
    totalLength: responseText.length,
  });
  return hasModelMessage;
}

export function finalizeStreamingReplyMessage(options: {
  chatMode: DesktopPetChatMode;
  finalResponse: string;
  groupInteractionPlan?: GroupChatInteractionPlan;
  hasModelMessage: boolean;
  modelMessageId: string;
  responseText: string;
  targetSlot: ChatResponseTargetSlot;
}) {
  const {
    chatMode,
    finalResponse,
    groupInteractionPlan,
    hasModelMessage,
    modelMessageId,
    responseText,
    targetSlot,
  } = options;

  if (!hasModelMessage && finalResponse) {
    desktopPetChatStore.addMessage({
      id: modelMessageId,
      role: 'model',
      text: finalResponse,
      chatMode,
      petId: targetSlot.id,
      petName: targetSlot.personality.name,
      ...delegatedScopeFields(targetSlot.id),
      replyToPetId: groupInteractionPlan?.replyToPetId ?? null,
      replyToPetName: groupInteractionPlan?.replyToPetName ?? null,
      replyToPetIds: groupInteractionPlan?.replyToPetIds ?? [],
      replyToPetNames: groupInteractionPlan?.replyToPetNames ?? [],
      groupInteractionKind: groupInteractionPlan?.groupInteractionKind,
      storyId: chatMode === 'story'
        ? desktopPetChatStore.getState().storySession?.definition.id ?? null
        : null,
    });
    return;
  }

  if (hasModelMessage && finalResponse !== responseText) {
    desktopPetChatStore.updateMessageText(modelMessageId, finalResponse);
  }
}

export function flushStreamingReplySpeechTail(options: {
  enqueueReplyVoiceSegment: (text: string, playbackToken: number, targetPetId: string | null, cueMood?: SpeechMood | null) => void;
  cueMood?: SpeechMood | null;
  pendingSpeechBuffer: string;
  playbackToken: number;
  targetPetId: string;
}) {
  const {
    cueMood = null,
    enqueueReplyVoiceSegment,
    pendingSpeechBuffer,
    playbackToken,
    targetPetId,
  } = options;

  const finalSpeechExtraction = extractReadySpeechSegments(pendingSpeechBuffer, {
    flushAll: true,
  });

  finalSpeechExtraction.segments.forEach((segment) => {
    enqueueReplyVoiceSegment(segment, playbackToken, targetPetId, cueMood);
  });

  const remainingTail = finalSpeechExtraction.remaining.trim();
  if (remainingTail) {
    enqueueReplyVoiceSegment(remainingTail, playbackToken, targetPetId, cueMood);
  }
}
