import { useEffect, useRef, type MutableRefObject } from 'react';
import { desktopPetChatStore } from '../chatStore';
import { settingsForPet } from '../settings/apiProfiles';
import { buildScopedChatHistory } from '../components/chat/chatScopedContextUtils';
import { createChatMessageId } from '../components/chat/multiPetChat';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { speakCompanionLine } from '../life-companion/companionLineSpeech';
import { lastSelfStartedSpeechAt, smallTalkMustWait } from '../life-companion/selfStartedSpeech';
import { lifeCompanionRuntimeOverrideStore } from '../life-companion/lifeCompanionRuntimeOverride';
import { isLifeCompanionQuietHour } from '../life-companion/lifeCompanionScheduler';
import { getDesktopPetSlots, type DesktopPetSlot } from '../multiPetRoster';
import type { PetConfig } from '../types';
import { describeCognitionForReply } from './characterCognitionRules';
import { describeUnanswered, lineIsAbout } from './concernRaising';
import { isCognitionPaused, readCharacterCognition, updateCharacterCognition } from './characterCognitionStore';
import {
  buildProactiveLineInstruction,
  decideProactiveSpeech,
  spendConcern,
  strongestConcern,
  talkBlockedBy,
  trackPresence,
  wakeBlockedBy,
  type ProactiveCandidate,
  type ProactiveSpeechDecision,
} from './proactiveSpeechRules';
import { readProactiveSpeechLog, recordProactiveSpeech, setProactiveWaitingReason } from './proactiveSpeechStore';
import { applyWakeAnswer, buildWakeInstruction, newSelfWakeState, notebookInARow, parseWakeAnswer, pickWaker, soonestWake, type SelfWakeState } from './selfWakeRules';
import { readSelfWake, saveSelfWake } from './selfWakeStore';
import { webLearningWake } from '../web-learning/webLearningOffer';
import { webLearningStore } from '../web-learning/webLearningStore';

// The character speaks first (cognition layer phase 2). A heartbeat checks once a minute without
// the model. Since 2026-11-25 she schedules herself (selfWakeRules): when her own wake time comes,
// or a concern builds up enough to wake her early, she decides to talk, stay quiet or write in her
// notebook, and when to wake next. Coming back after being away still gets the one hello. Lines
// come from her own persona and recent private chat; no fixed lines.

const HEARTBEAT_MS = 60_000;
const FIRST_CHECK_DELAY_MS = 90_000;
const LINE_TIMEOUT_MS = 30_000;
const RECENT_PRIVATE_MESSAGES = 12;

function isEnabled(config: PetConfig) {
  const settings = config.settings.lifeCompanion;
  return Boolean(settings?.proactiveEnabled)
    && settings?.characterCognitionEnabled !== false
    && !isCognitionPaused()
    && !lifeCompanionRuntimeOverrideStore.getSnapshot().manualSuspended;
}

function lastUserMessageAt() {
  const messages = desktopPetChatStore.getState().messages;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') return messages[index].createdAt ?? null;
  }
  return null;
}

async function readIdleMs() {
  try {
    const seconds = await window.desktopPetShell?.getSystemIdleSeconds?.();
    return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds * 1000 : null;
  } catch {
    return null;
  }
}

async function composeLine(config: PetConfig, slot: DesktopPetSlot, instruction: string, keepLines = false) {
  const history = buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', slot.id).slice(-RECENT_PRIVATE_MESSAGES);
  const { getPetResponseStrict } = await import('../services/geminiService');
  const reply = await getPetResponseStrict(
    history,
    instruction,
    slot.personality,
    { ...settingsForPet(config.settings, slot.id), webSearchEnabled: false },
    'block',
    [],
    AbortSignal.timeout(LINE_TIMEOUT_MS),
  );
  return keepLines ? reply.trim() : reply.replace(/\s+/gu, ' ').trim();
}

function postLine(slot: DesktopPetSlot, text: string) {
  const chat = desktopPetChatStore.getState();
  // Something else may have been said while she was thinking of hers.
  if (chat.isTyping || chat.isSpeaking || smallTalkMustWait()) return false;
  desktopPetChatStore.addMessage({
    chatMode: 'single',
    createdAt: Date.now(),
    id: createChatMessageId(`proactive-${slot.id}`),
    petId: slot.id,
    petName: slot.personality.name,
    role: 'model',
    text,
  });
  speakCompanionLine(text, slot.id);
  return true;
}

/** Her line for this decision: composed by her persona, posted to her private chat and spoken. */
export async function deliverProactiveLine(
  config: PetConfig,
  slot: DesktopPetSlot,
  decision: Extract<ProactiveSpeechDecision, { speak: true }>,
): Promise<'spoken' | string> {
  const now = Date.now();
  const cognition = decision.candidate.cognition;
  const instruction = [
    buildProactiveLineInstruction({ concernNotedAt: decision.concern.createdAt, concernText: decision.concern.text, kind: decision.kind, moodLabel: cognition.mood.label, now }),
    describeCognitionForReply(cognition, now),
    describeUnanswered(cognition, now),
  ].filter(Boolean).join('\n\n');
  const line = await composeLine(config, slot, instruction);
  if (!line) return '她想说的话没有生成出来，下次再试';
  if (!postLine(slot, line)) return '正在聊天或说话，等一下';
  const spokenAt = Date.now();
  updateCharacterCognition(slot.id, (current) => spendConcern(current, decision.concern.id, spokenAt));
  recordProactiveSpeech({ at: spokenAt, concernText: decision.concern.text, kind: decision.kind, name: slot.personality.name, roleId: slot.id });
  pushFrontendRuntimeLog('主动说话', `${slot.personality.name} 主动开口`, { charge: decision.charge, kind: decision.kind, petId: slot.id });
  return 'spoken';
}

/** Her plan, started (staggered) when she has none or it went stale while the app was closed. */
function wakePlanFor(roleId: string, now: number, index: number) {
  const stored = readSelfWake(roleId);
  if (stored && now - stored.nextWakeAt < STALE_WAKE_MS) return stored;
  const fresh = stored
    ? { ...stored, nextWakeAt: newSelfWakeState(roleId, now, index).nextWakeAt }
    : newSelfWakeState(roleId, now, index);
  saveSelfWake(fresh);
  return fresh;
}

const STALE_WAKE_MS = 60 * 60_000;
/** What she looked at online within this time counts as seen. */
const SEEN_LATELY_MS = 14 * 24 * 60 * 60_000;
const WAKE_CHOICE_LABELS = { learn: '想去网上看看，问了你', own: '写了小本子', quiet: '醒了，没说话', talk: '主动开口' } as const;

/** One wake: she decides what to do and when to wake next. */
async function wakeCharacter(config: PetConfig, slot: DesktopPetSlot, candidate: ProactiveCandidate, state: SelfWakeState, early: boolean) {
  const now = Date.now();
  const cognition = candidate.cognition;
  const noTalkReason = talkBlockedBy({ justCameBack: false, lastSelfStartedAt: lastSelfStartedSpeechAt(), lastUserMessageAt: lastUserMessageAt(), log: readProactiveSpeechLog(now), now, roleId: slot.id });
  const best = strongestConcern(cognition, now);
  // Going online is offered only when she may ask now (the user's limits, the plugin, the budget).
  const learnBlocked = webLearningWake.blockedFor(slot.id);
  const trips = webLearningStore.get().entries.filter((entry) => entry.petId === slot.id);
  const lastTrip = trips.reduce((max, entry) => Math.max(max, entry.startedAt), 0);
  const seen = trips.filter((entry) => now - entry.startedAt < SEEN_LATELY_MS).slice(-3).map((entry) => entry.topic);
  // How long since she last went: a reason of her own to want to (she still decides).
  const daysSince = lastTrip ? Math.floor((now - lastTrip) / (24 * 60 * 60_000)) : null;
  const learn = { blocked: learnBlocked, daysSince, notes: learnBlocked === null ? webLearningWake.notesFor(slot.id) : [], seen };
  const instruction = buildWakeInstruction({
    earlyBecause: early ? best?.concern.text : undefined,
    learn,
    mindText: [describeCognitionForReply(cognition, now), describeUnanswered(cognition, now)].filter(Boolean).join('\n'),
    notebook: state.notebook,
    notebookInARow: notebookInARow(state),
    noTalkReason,
    now,
    ownSkipped: state.ownSkipped,
  });
  let raw = '';
  try {
    raw = await composeLine(config, slot, instruction, true);
  } catch (error) {
    // A failed call still uses up this wake (as quiet, an hour later), so a model
    // that keeps failing is not asked again every minute.
    pushFrontendRuntimeLog('主动说话', `${slot.personality.name} 醒来时生成失败`, { error: error instanceof Error ? error.message : String(error) });
  }
  const answer = parseWakeAnswer(raw, !noTalkReason, learnBlocked === null);
  if (answer.choice === 'learn') {
    const notAsked = await webLearningWake.ask(slot.id, answer.text);
    if (notAsked) {
      pushFrontendRuntimeLog('主动说话', `${slot.personality.name} 想去网上看看，没问成`, { petId: slot.id, reason: notAsked });
      answer.choice = 'quiet';
      answer.text = '';
    } else {
      recordProactiveSpeech({ at: Date.now(), concernText: `想去网上看看：${answer.text}`, kind: 'self-wake', name: slot.personality.name, roleId: slot.id });
    }
  }
  if (answer.choice === 'talk') {
    if (postLine(slot, answer.text)) {
      const spokenAt = Date.now();
      // Which one she really talked about: not always the strongest (that one was marked, the said one was not).
      const said = cognition.concerns.find((concern) => lineIsAbout(concern, answer.text)) ?? (early ? best?.concern : undefined);
      if (said) updateCharacterCognition(slot.id, (current) => spendConcern(current, said.id, spokenAt));
      recordProactiveSpeech({ at: spokenAt, concernText: said?.text ?? '醒来时想跟你说说话', kind: 'self-wake', name: slot.personality.name, roleId: slot.id });
    } else {
      answer.choice = 'quiet';
      answer.text = '';
    }
  }
  saveSelfWake(applyWakeAnswer(readSelfWake(slot.id) ?? state, answer, Date.now()));
  if (answer.choice !== 'talk') setProactiveWaitingReason(`${slot.personality.name}${WAKE_CHOICE_LABELS[answer.choice]}，${answer.nextMinutes} 分钟后再醒`, Date.now());
  pushFrontendRuntimeLog('主动说话', `${slot.personality.name} 醒来：${WAKE_CHOICE_LABELS[answer.choice]}`, { early, learn: learnBlocked ?? 'offered', nextMinutes: answer.nextMinutes, petId: slot.id });
}

export function useProactiveSpeech({ configRef }: { configRef: MutableRefObject<PetConfig> }) {
  const presence = useRef<{ awaySince: number | null }>({ awaySince: null });
  const running = useRef(false);

  useEffect(() => {
    let disposed = false;

    const beat = async () => {
      if (running.current || disposed) return;
      running.current = true;
      try {
        const config = configRef.current;
        const now = Date.now();
        const idleMs = await readIdleMs();
        const tracked = trackPresence(presence.current, idleMs, now);
        presence.current = { awaySince: tracked.awaySince };
        const slots = getDesktopPetSlots(config);
        const chat = desktopPetChatStore.getState();
        const candidates: ProactiveCandidate[] = slots.flatMap((slot) => {
          const cognition = readCharacterCognition(slot.id);
          return cognition ? [{ cognition, name: slot.personality.name, roleId: slot.id }] : [];
        });
        const floors = {
          chatBusy: chat.isTyping || chat.isSpeaking || chat.chatMode !== 'single',
          enabled: isEnabled(config),
          idleMs,
          quietHours: isLifeCompanionQuietHour(config.settings.lifeCompanion, new Date(now)),
        };
        const notNow = wakeBlockedBy(floors);
        if (notNow) {
          setProactiveWaitingReason(notNow, now);
          return;
        }
        if (!tracked.justCameBack) {
          const awake = slots.filter((slot) => slot.enabled).flatMap((slot, index) => {
            const candidate = candidates.find((item) => item.roleId === slot.id);
            if (!candidate) return [];
            return [{ candidate, charge: strongestConcern(candidate.cognition, now)?.charge ?? 0, name: slot.personality.name, roleId: slot.id, slot, state: wakePlanFor(slot.id, now, index) }];
          });
          const pick = pickWaker(now, awake);
          const waker = pick ? awake.find((item) => item.roleId === pick.roleId) : null;
          if (!pick || !waker) {
            const next = soonestWake(awake);
            setProactiveWaitingReason(next ? `还没到谁醒来的时候（下一个：${next}）` : '还没有谁有自己的作息', now);
            return;
          }
          if (disposed) return;
          await wakeCharacter(config, waker.slot, waker.candidate, waker.state, pick.early);
          return;
        }
        // Back after being away: the one hello, as before.
        const decision = decideProactiveSpeech({
          ...floors,
          candidates,
          justCameBack: true,
          lastSelfStartedAt: lastSelfStartedSpeechAt(),
          lastUserMessageAt: lastUserMessageAt(),
          log: readProactiveSpeechLog(now),
          now,
        });
        if ('reason' in decision) {
          setProactiveWaitingReason(decision.reason, now);
          return;
        }
        const slot = slots.find((item) => item.id === decision.candidate.roleId);
        if (!slot || disposed) return;
        const outcome = await deliverProactiveLine(config, slot, decision);
        if (outcome !== 'spoken') setProactiveWaitingReason(outcome, Date.now());
      } catch (error) {
        setProactiveWaitingReason('上次想开口时出错了，下次再试', Date.now());
        pushFrontendRuntimeLog('主动说话', '生成失败', { error: error instanceof Error ? error.message : String(error) });
      } finally {
        running.current = false;
      }
    };

    const first = window.setTimeout(() => { void beat(); }, FIRST_CHECK_DELAY_MS);
    const interval = window.setInterval(() => { void beat(); }, HEARTBEAT_MS);
    return () => {
      disposed = true;
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [configRef]);
}
