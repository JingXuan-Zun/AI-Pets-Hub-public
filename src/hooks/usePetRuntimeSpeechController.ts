import { resolveSegmentSpeechMood } from '../voice/speechMood';
import { isChatModelConfigured } from '../onboarding/onboardingApiSetup';
import { useCallback, useRef, type MutableRefObject } from 'react';
import { settingsForPet } from '../settings/apiProfiles';
import { desktopPetChatStore } from '../chatStore';
import { buildScopedChatHistory } from '../components/chat/chatScopedContextUtils';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { waitForQuietTurn } from '../components/chat/quietTurn';
import { speakText, stopVoicePlayback } from '../services/voiceService';
import { type PetAutoSpeechTrigger, type PetConfig } from '../types';
import { getVoiceErrorMessage, isVoiceCancellationError } from '../voice/errorMessages';
import { resolvePetMessageExpressionAction } from '../pet-runtime/interactions/petMessageExpressionSignals';
import { MAX_OTHER_GREETERS, saveGreetingDay, type StartupGreetingPlan } from '../life-companion/startupGreetingPlan';
import { getStartupGreetingLlmResponse, startupGreetingSnapshot } from '../life-companion/startupGreetingLlm';
import { describeCognitionForReply } from '../character-cognition/characterCognitionRules';
import { describeUnanswered } from '../character-cognition/concernRaising';
import { readCharacterCognition } from '../character-cognition/characterCognitionStore';
import { resolvePetVoiceSettings } from '../voice/petVoiceSettings';
import { getDesktopPetSlot, PRIMARY_DESKTOP_PET_SLOT_ID } from '../multiPetRoster';

/** Her mood and concerns for the startup moment (none yet: nothing). */
function mindTextFor(petId: string) {
  const cognition = readCharacterCognition(petId);
  return cognition ? [describeCognitionForReply(cognition, Date.now()), describeUnanswered(cognition, Date.now())].filter(Boolean).join('\n') : '';
}

interface UsePetRuntimeSpeechControllerOptions {
  addLog: (message: string) => void;
  configRef: MutableRefObject<PetConfig>;
}

export function usePetRuntimeSpeechController({
  addLog,
  configRef,
}: UsePetRuntimeSpeechControllerOptions) {
  const autoSpeechStopRef = useRef<(() => void) | null>(null);
  const autoSpeechTokenRef = useRef(0);
  const autoSpeechQueueRef = useRef<Promise<void>>(Promise.resolve());
  const startupGreetingTokenRef = useRef(0);
  const startupGreetingAbortRef = useRef<AbortController | null>(null);

  const waitForChatIdle = useCallback((signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const isIdle = () => {
      const state = desktopPetChatStore.getState();
      return !state.isTyping && !state.isSpeaking;
    };
    if (signal.aborted) {
      reject(new DOMException('Startup greeting cancelled', 'AbortError'));
      return;
    }
    if (isIdle()) {
      resolve();
      return;
    }

    let settled = false;
    let unsubscribe = () => undefined;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve();
    };
    const onAbort = () => finish(new DOMException('Startup greeting cancelled', 'AbortError'));
    unsubscribe = desktopPetChatStore.subscribe(() => {
      if (isIdle()) finish();
    });
    signal.addEventListener('abort', onAbort, { once: true });
  }), []);

  // Any character can speak up on her own now (greetings, hunger, affection), not only the
  // main one: the line is posted and voiced as that character.
  const resolveSpeaker = useCallback((petId: string | null | undefined) => {
    const slot = getDesktopPetSlot(configRef.current, petId || PRIMARY_DESKTOP_PET_SLOT_ID);
    return slot
      ? { id: slot.id, personality: slot.personality }
      : { id: PRIMARY_DESKTOP_PET_SLOT_ID, personality: configRef.current.personality };
  }, [configRef]);

  const playPetSpeech = useCallback(async (text: string, settings: PetConfig['settings'], petId: string = PRIMARY_DESKTOP_PET_SLOT_ID) => {
    if (!text.trim()) {
      return;
    }
    const speaker = resolveSpeaker(petId);

    desktopPetChatStore.addMessage({
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `runtime-message-${Date.now()}`,
      role: 'model',
      text,
      chatMode: 'single',
      petId: speaker.id,
      petName: speaker.personality.name,
    });

    // Shown already; said once whoever has the floor is done (it used to stay silent then).
    if (!await waitForQuietTurn()) return;

    autoSpeechStopRef.current?.();
    autoSpeechStopRef.current = null;
    stopVoicePlayback();

    if (!settings.voiceEnabled || !settings.autoSpeakResponses) {
      desktopPetChatStore.setSpeaking(false);
      return;
    }

      const playbackToken = ++autoSpeechTokenRef.current;
    try {
      desktopPetChatStore.setSpeaking(true);
      desktopPetChatStore.setSpeakingPetId(speaker.id);
      const expressionAction = resolvePetMessageExpressionAction(text);
      desktopPetChatStore.setSpeechExpressionAction(speaker.id, expressionAction);
      const speechMood = resolveSegmentSpeechMood(text, { expressionAction });
      desktopPetChatStore.setSpeechMood(speaker.id, speechMood);
      pushFrontendRuntimeLog('语音', '开始主动播报', {
        provider: settings.ttsProvider,
        textLength: text.length,
      });
      const voiceSettings = resolvePetVoiceSettings({ ...configRef.current, settings }, speaker.id);
      const playback = await speakText(text, voiceSettings, undefined, { expressionAction, speechMood });
      if (playbackToken !== autoSpeechTokenRef.current) {
        playback.stop();
        return;
      }

      autoSpeechStopRef.current = () => playback.stop();
      await playback.done;
    } catch (error) {
      if (isVoiceCancellationError(error)) {
        pushFrontendRuntimeLog('语音', '主动播报已取消');
        return;
      }

      pushFrontendRuntimeError('语音', '主动播报失败', error, {
        provider: settings.ttsProvider,
      });
      console.error('Pet voice playback failed:', error);
      const message = `语音播报失败：${getVoiceErrorMessage(error, '请检查本地语音设置。')}`;
      desktopPetChatStore.setStatusMessage(message);
      addLog(message);
    } finally {
      if (playbackToken === autoSpeechTokenRef.current) {
        autoSpeechStopRef.current = null;
        desktopPetChatStore.setSpeaking(false);
        desktopPetChatStore.setSpeakingPetId(null);
        desktopPetChatStore.setSpeechExpressionAction(speaker.id, null);
      }
    }
  }, [addLog, configRef, resolveSpeaker]);

  const enqueueTriggeredPetSpeech = useCallback((trigger: PetAutoSpeechTrigger) => {
    // The life companion switches for these lines were shown in settings but never checked.
    const lifeCompanion = configRef.current.settings.lifeCompanion;
    if (trigger.kind === 'affection-milestone' && lifeCompanion?.affectionEnabled === false) return;
    // With feelings that only grow, affection just sits at the top (each launch jumps it there):
    // that jump is not a milestone worth a line.
    if (trigger.kind === 'affection-milestone' && lifeCompanion?.feelingsNeverDrop !== false) return;
    // No chat model yet (first run): these lines cannot be made; the guide is talking instead.
    if (!isChatModelConfigured(configRef.current.settings)) return;
    if (trigger.kind !== 'affection-milestone' && lifeCompanion?.hungerEnabled === false) return;
    autoSpeechQueueRef.current = autoSpeechQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const { getPetTriggeredResponse } = await import('../services/geminiService');
          pushFrontendRuntimeLog('对话', '开始生成主动对话', {
            trigger: trigger.kind,
          });
          const speaker = resolveSpeaker(trigger.petId);
          const text = await getPetTriggeredResponse(
            desktopPetChatStore.getState().messages,
            trigger,
            speaker.personality,
            configRef.current.settings,
          );

          if (!text.trim()) {
            pushFrontendRuntimeLog('对话', '主动对话生成为空', {
              trigger: trigger.kind,
            });
            return;
          }

          pushFrontendRuntimeLog('对话', '主动对话生成完成', {
            trigger: trigger.kind,
            textLength: text.length,
          });
          await playPetSpeech(text, configRef.current.settings, speaker.id);
        } catch (error) {
          pushFrontendRuntimeError('对话', '主动对话生成失败', error, {
            trigger: trigger.kind,
          });
          console.error('Triggered pet speech generation failed:', error);
          addLog(
            error instanceof Error
              ? `主动对话生成失败：${error.message}`
              : '主动对话生成失败，请稍后再试。',
          );
        }
      });
  }, [addLog, configRef, playPetSpeech, resolveSpeaker]);

  /** Greets as planned, one after another (one queued task, so they do not cancel each other). */
  const enqueueStartupGreeting = useCallback((plan: StartupGreetingPlan) => {
    const petIds = [...(plan.main ? [plan.main] : []), ...plan.others];
    if (!petIds.length) return;
    let othersSpoke = 0;
    const requestToken = ++startupGreetingTokenRef.current;
    startupGreetingAbortRef.current?.abort();
    const abortController = new AbortController();
    startupGreetingAbortRef.current = abortController;
    // The chat as it is now; a character the user has written to since then skips her greeting.
    const snapshot = startupGreetingSnapshot(desktopPetChatStore.getState().messages);
    const userIsTalkingTo = (petId: string) => {
      if (!snapshot.userSpokeTo(desktopPetChatStore.getState().messages, petId)) return false;
      pushFrontendRuntimeLog('对话', '用户已经在和这个角色聊天，跳过她的启动问候', { petId });
      return true;
    };
    autoSpeechQueueRef.current = autoSpeechQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (requestToken !== startupGreetingTokenRef.current || abortController.signal.aborted) return;
        try {
          for (const petId of petIds) {
            const speaker = resolveSpeaker(petId);
            if (userIsTalkingTo(speaker.id)) continue;
            const isMain = petId === plan.main;
            if (!isMain && othersSpoke >= MAX_OTHER_GREETERS) break;
            pushFrontendRuntimeLog('对话', '开始生成启动模型问候', { firstToday: plan.firstToday, petId: speaker.id });
            const text = await getStartupGreetingLlmResponse({
              // Only her own private chat (it was every chat of every character).
              history: buildScopedChatHistory(snapshot.messages, 'single', speaker.id),
              firstToday: plan.firstToday && isMain,
              mindText: mindTextFor(speaker.id),
              personality: speaker.personality,
              settings: settingsForPet(configRef.current.settings, speaker.id),
              signal: abortController.signal,
            });
            if (requestToken !== startupGreetingTokenRef.current || abortController.signal.aborted) return;
            if (userIsTalkingTo(speaker.id)) continue;
            if (!text) {
              pushFrontendRuntimeLog('对话', '她这次开机没想打招呼', { petId: speaker.id });
              continue;
            }
            await waitForChatIdle(abortController.signal);
            if (requestToken !== startupGreetingTokenRef.current || abortController.signal.aborted) return;
            if (userIsTalkingTo(speaker.id)) continue;
            await playPetSpeech(text, configRef.current.settings, speaker.id);
            // Counted as greeted only once it was: a failed try leaves the day open for the next start.
            if (isMain) saveGreetingDay(Date.now());
            else othersSpoke += 1;
          }
          addLog('启动问候已发送');
        } catch (error) {
          if (abortController.signal.aborted || requestToken !== startupGreetingTokenRef.current) return;
          pushFrontendRuntimeError('对话', '启动模型问候生成失败', error);
          console.error('Startup greeting generation failed:', error);
          const message = '启动问候生成失败，请检查模型配置。';
          desktopPetChatStore.setStatusMessage(message);
          addLog(message);
        } finally {
          if (startupGreetingAbortRef.current === abortController) {
            startupGreetingAbortRef.current = null;
          }
        }
      });
  }, [addLog, configRef, playPetSpeech, resolveSpeaker, waitForChatIdle]);

  const cleanupAutoSpeech = useCallback(() => {
    startupGreetingTokenRef.current += 1;
    startupGreetingAbortRef.current?.abort();
    startupGreetingAbortRef.current = null;
    autoSpeechTokenRef.current += 1;
    autoSpeechStopRef.current?.();
    autoSpeechStopRef.current = null;
    stopVoicePlayback();
    desktopPetChatStore.setSpeakingPetId(null);
    desktopPetChatStore.setSpeechExpressionAction('primary', null);
  }, []);

  return {
    cleanupAutoSpeech,
    enqueueStartupGreeting,
    enqueueTriggeredPetSpeech,
  };
}
