import { useChatSessions } from '../../chat-sessions/useChatSessions';
import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import { enqueueReplayVoiceSegments } from './replayVoiceSegments';
import { useWebLearning } from '../../web-learning/useWebLearning';
import { useIncidentConcern } from '../../incidents/useIncidentConcern';
import { useMemoryFollowUp } from '../../neural-memory/useMemoryFollowUp';
import { requestCharacterHandoff } from '../../character-handoff/handoffStore';
import { useCharacterHandoff } from '../../character-handoff/useCharacterHandoff';
import { useCharacterGrowth } from '../../character-growth/useCharacterGrowth';
import { useVoiceMemoryAsk } from '../../neural-memory/useVoiceMemoryAsk';
import { useCallback, useEffect, useRef } from 'react';
import { type AgentChatCommandHandler } from '../../agent/agentChatCommand';
import { desktopPetChatStore, useDesktopPetChatStore } from '../../chatStore';
import { type PetConfig, type PetConfigUpdateHandler } from '../../types';
import { publishChatStatusMessage } from './chatSessionRuntimeUtils';
import { usePetChatMessageSender } from './usePetChatMessageSender';
import { usePetChatSessionControls } from './usePetChatSessionControls';
import { usePetChatSessionRuntime } from './usePetChatSessionRuntime';
import { usePetChatVoicePlayback } from './usePetChatVoicePlayback';
import { usePetChatVoiceInputController } from './usePetChatVoiceInputController';
import { usePetChatResponseTurn } from './usePetChatResponseTurn';
import { useGroupTopicLifecycleScheduler } from './group/topic/useGroupTopicLifecycleScheduler';
import {
  useNeuralMemoryProposalCapture,
  type NeuralMemoryReplyCompletedEvent,
} from '../../neural-memory/useNeuralMemoryProposalCapture';
import { useCharacterMemoryMaintenance } from '../../character-memory/useCharacterMemoryMaintenance';
import { useMemoryDreaming } from '../../character-memory/useMemoryDreaming';
import { useCharacterCognition } from '../../character-cognition/useCharacterCognition';
import { useProactiveSpeech } from '../../character-cognition/useProactiveSpeech';
import { useRelationshipSelfReview } from '../../character-cognition/useRelationshipSelfReview';
import { useSharedUserMemoryCapture } from '../../character-memory/useSharedUserMemoryCapture';
import { useVoiceWakeListener } from './useVoiceWakeListener';
import { useApprovalVoiceListener } from './useApprovalVoiceListener';
import { useQqBridge } from '../../qq-bridge/useQqBridge';
import { loadChatTargetSnapshot } from '../../chatTargetSnapshot';
import { getDesktopPetSlot } from '../../multiPetRoster';

// Read before anything at startup can change the chat partner.
const initialChatTarget = loadChatTargetSnapshot();
import { waitForQuietTurn } from './quietTurn';
import { registerCompanionLineSpeaker } from '../../life-companion/companionLineSpeech';
import { useWeixinBridge } from '../../weixin-bridge/useWeixinBridge';
import { usePhoneAppBridge } from '../../phone-app-bridge/usePhoneAppBridge';
import { useAutoRememberProposals } from '../../neural-memory/useAutoRememberProposals';

interface UsePetChatSessionOptions {
  config: PetConfig;
  onUpdateConfig: PetConfigUpdateHandler;
  onPetMessage?: (text: string) => void;
  onStatusMessage?: (message: string) => void;
  onAgentChatCommand?: AgentChatCommandHandler;
  onOpenChat?: () => void;
}

export function usePetChatSession({
  config,
  onUpdateConfig,
  onPetMessage,
  onStatusMessage,
  onAgentChatCommand,
  onOpenChat,
}: UsePetChatSessionOptions) {
  const chatState = useDesktopPetChatStore();
  const {
    activePetId,
    animationToolTriggersByPetId,
    chatMode,
    groupChatContinuationMode,
    groupUserAttention,
    inputValue,
    isGroupChatRunning,
    isListening,
    isSpeaking,
    isTyping,
    lastReplayableAnimationToolTriggersByPetId,
    latestPetMessage,
    latestPetMessages,
    messages,
    speakingPetId,
    statusMessage,
    typingPetId,
    webSearchStatusMessage,
  } = chatState;
  const {
    activeChatRequestTokenRef,
    configRef,
    groupChatContinuationEnabledRef,
    activeGroupRuntimeRef,
    voiceInputSessionRef,
    voiceTranscriptRef,
  } = usePetChatSessionRuntime({ config });
  useGroupTopicLifecycleScheduler({ activeGroupRuntimeRef, configRef, onUpdateConfig });

  const publishStatusMessage = useCallback((message: string) => {
    publishChatStatusMessage(message, onStatusMessage);
  }, [onStatusMessage]);
  const {
    enqueueReplyVoiceSegment,
    extractStreamingSpeech,
    getPlaybackToken,
    playVoiceText,
    stopPetSpeech,
    toggleVoiceEnabled,
    warmLocalReplyVoice,
  } = usePetChatVoicePlayback({
    configRef,
    onUpdateConfig,
    publishStatusMessage,
  });
  const {
    resetChatSession,
    setActivePetId,
    setChatMode,
    setGroupChatContinuationMode,
    stopAgentRun,
    stopGroupChat,
  } = usePetChatSessionControls({
    activeChatRequestTokenRef,
    configRef,
    groupChatContinuationEnabledRef,
    activeGroupRuntimeRef,
    publishStatusMessage,
    stopPetSpeech,
    voiceInputSessionRef,
    voiceTranscriptRef,
  });
  const captureNeuralMemoryProposals = useNeuralMemoryProposalCapture({ configRef, onUpdateConfig });
  const maintainCharacterMemory = useCharacterMemoryMaintenance({ configRef, onUpdateConfig });
  // 做梦: once a day she reads back the chat and checks her automatic memory against it.
  useMemoryDreaming({ configRef, onUpdateConfig });
  const captureSharedUserMemory = useSharedUserMemoryCapture({ configRef, onUpdateConfig });
  const updateCharacterCognition = useCharacterCognition({ configRef });
  // 知识记忆人格: she sometimes looks back and proposes what she has grown into.
  const reflectCharacterGrowth = useCharacterGrowth({ configRef, onUpdateConfig });
  // Several conversations per character (sessions, 12-11).
  useChatSessions({ configRef, onUpdateConfig });
  useProactiveSpeech({ configRef });
  useIncidentConcern({ configRef });
  useMemoryFollowUp({ configRef });
  // After a switch the new character picks up where things were and speaks first.
  useCharacterHandoff({ configRef });
  // Voice conversation: she asks out loud before remembering; a spoken yes/no answers it.
  useVoiceMemoryAsk({ config, configRef, onUpdateConfig, publishStatusMessage });
  useAutoRememberProposals({ config, configRef, onUpdateConfig });
  // Online learning: she asks to go learn something; a yes sends her off in the background.
  useWebLearning({ configRef, onUpdateConfig });
  useRelationshipSelfReview({ configRef, onUpdateConfig });
  const onReplyCompleted = useCallback((event: NeuralMemoryReplyCompletedEvent) => {
    captureSharedUserMemory(event);
    captureNeuralMemoryProposals(event);
    maintainCharacterMemory(event);
    updateCharacterCognition(event);
    reflectCharacterGrowth(event);
  }, [captureNeuralMemoryProposals, captureSharedUserMemory, maintainCharacterMemory, reflectCharacterGrowth, updateCharacterCognition]);
  const runPetResponseTurn = usePetChatResponseTurn({
    activeChatRequestTokenRef,
    configRef,
    enqueueReplyVoiceSegment,
    extractStreamingSpeech,
    onPetMessage,
    onReplyCompleted,
  });
  const {
    resolveAgentApproval,
    resolveGroupUserAttention,
    sendMessage,
  } = usePetChatMessageSender({
    activeChatRequestTokenRef,
    activeGroupRuntimeRef,
    configRef,
    getPlaybackToken,
    groupChatContinuationEnabledRef,
    onUpdateConfig,
    playVoiceText,
    resetChatSession,
    runPetResponseTurn,
    stopGroupChat,
    stopPetSpeech,
    onAgentChatCommand,
    voiceInputSessionRef,
    voiceTranscriptRef,
    warmLocalReplyVoice,
  });

  // Replays only pass the text across windows; the speaker is recovered from the history so the
  // message is replayed in the voice of the character who said it.
  // Read sentence by sentence (first sound after a few seconds), like a live reply.
  const playMessageVoice = useCallback(async (text: string) => {
    const { activePetId, messages } = desktopPetChatStore.getState();
    const author = [...messages].reverse().find((message) => message.role === 'model' && message.text === text);
    const petId = author?.petId ?? activePetId;
    stopPetSpeech();
    const queued = enqueueReplayVoiceSegments({
      enqueue: enqueueReplyVoiceSegment,
      extractStreamingSpeech,
      playbackToken: getPlaybackToken(),
      skipBracketContent: configRef.current.settings.speechSkipBracketContent,
      targetPetId: petId,
      text,
    });
    pushFrontendRuntimeLog('voice', 'manual voice replay queued', { segments: queued, textLength: text.length });
    if (queued === 0) await playVoiceText(text, { force: true, petId, source: 'manual' });
  }, [configRef, enqueueReplyVoiceSegment, extractStreamingSpeech, getPlaybackToken, playVoiceText, stopPetSpeech]);

  const voiceInputController = usePetChatVoiceInputController({
    configRef,
    onOpenChat,
    publishStatusMessage,
    sendMessage,
    stopPetSpeech,
    voiceInputSessionRef,
    voiceTranscriptRef,
  });
  // Waking a character by its own phrase opens a private chat with it (desktop and chat window follow).
  const onWakeCharacter = useCallback((petId: string) => {
    requestCharacterHandoff(petId, 'woken');
    setChatMode('single');
    setActivePetId(petId);
  }, [setActivePetId, setChatMode]);
  // Carry on with the character and mode of the last session, once the roster is loaded and
  // she is still there (a removed or disabled character falls back to the default).
  const chatTargetRestoredRef = useRef(false);
  useEffect(() => {
    if (chatTargetRestoredRef.current) return;
    const { activePetId: savedPetId, chatMode: savedMode } = initialChatTarget;
    const slot = savedPetId ? getDesktopPetSlot(config, savedPetId) : null;
    if (savedPetId && !slot) return;
    chatTargetRestoredRef.current = true;
    if (slot?.enabled) setActivePetId(slot.id);
    if (savedMode) setChatMode(savedMode);
  }, [config, setActivePetId, setChatMode]);
  // Lines the character posts on her own are spoken too. While a reply has the floor they wait for
  // its end (they used to stay silent: shown, never said); remarks on a game or the screen are still
  // skipped, a minute later they would be about something else.
  useEffect(() => {
    let turn: Promise<unknown> = Promise.resolve();
    return registerCompanionLineSpeaker((text, petId, options) => {
      if (options?.live) {
        const { isSpeaking, isTyping } = desktopPetChatStore.getState();
        if (!isTyping && !isSpeaking) void playVoiceText(text, { petId, signal: options.signal });
        return;
      }
      turn = turn.then(async () => {
        if (await waitForQuietTurn()) await playVoiceText(text, { petId });
      }).catch(() => undefined);
    });
  }, [playVoiceText]);
  const askAboutWaitingStep = useCallback((text: string) => void sendMessage(text, { notAnApprovalAnswer: true }), [sendMessage]);
  useApprovalVoiceListener({ config, conversationActive: voiceInputController.conversation.active, onQuestion: askAboutWaitingStep });
  useQqBridge({ config, configRef, sendMessage });
  useWeixinBridge({ config, configRef, sendMessage });
  usePhoneAppBridge({ config, configRef, sendMessage });
  useVoiceWakeListener({
    config,
    conversationActive: voiceInputController.conversation.active,
    onOpenChat,
    onWakeCharacter,
    onQuestion: askAboutWaitingStep,
    publishStatusMessage,
    startConversation: voiceInputController.conversation.startConversation,
  });

  return {
    activePetId,
    animationToolTriggersByPetId,
    chatMode,
    groupChatContinuationMode,
    groupUserAttention,
    inputValue,
    isGroupChatRunning,
    isListening,
    isSpeaking,
    isTyping,
    lastReplayableAnimationToolTriggersByPetId,
    latestPetMessage,
    latestPetMessages,
    messages,
    playMessageVoice,
    resolveAgentApproval,
    resolveGroupUserAttention,
    sendMessage,
    setActivePetId,
    setChatMode,
    setGroupChatContinuationMode,
    setInputValue: desktopPetChatStore.setInputValue,
    speakingPetId,
    statusMessage,
    stopAgentRun,
    stopGroupChat: () => stopGroupChat({ immediate: true, announce: true }),
    stopPetSpeech,
    typingPetId,
    webSearchStatusMessage,
    toggleVoiceEnabled,
    toggleVoiceInput: voiceInputController.toggleVoiceInput,
    voiceInputController,
  };
}
