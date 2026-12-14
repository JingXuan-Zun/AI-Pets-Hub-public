import { MAIN_CHAT_SESSION_ID } from '../chat-sessions/chatSessions';
import { settingsForSession, viewMemoryStateForSession } from '../chat-sessions/sessionMemory';
import { formatCharacterMemoryItemsForPrompt } from '../character-memory/characterMemoryTypes';
import { formatSharedUserMemoryForPrompt } from '../character-memory/sharedUserMemory';
import { stripLegacyGroupMemory } from '../group-memory';
import { getDesktopPetSlots } from '../multiPetRoster';
import { buildCharacterReplyStableInstruction, buildPersonaBeginDialogMessages } from '../services/geminiPromptService';
import { RELATIONSHIP_PERSPECTIVE_REMINDER } from '../services/relationshipPerspectiveRule';
import { settingsForPet } from '../settings/apiProfiles';
import { isRealWorldTimeAwarenessEnabled } from '../timeAwareness';
import type { PetConfig } from '../types';
import { parseModelRequestParams } from '../modelProviderSettings';
import { describeCognitionForReply } from '../character-cognition/characterCognitionRules';
import { readCharacterCognition } from '../character-cognition/characterCognitionStore';
import { describeHandoffForReply } from '../character-handoff/handoffRules';
import { readHandoffRecord } from '../character-handoff/handoffStore';
import { growthNoteFor } from '../character-growth/growthStore';

// What the phone needs to speak as her when it cannot reach this PC (step 3b): for each character
// the exact stable part of her reply prompt (built here by the same function the PC uses), her
// example dialogue and her memories already formatted the PC's way; and for everyone the shared
// "about you" memory and the global knowledge base. The phone picks memories and knowledge per
// message with a copy of the PC's selection rules (ai-pets-hub-mobile src/promptSelection.ts).
// No keys here: the main process adds the models (phoneAppSyncBundle.cjs) and encrypts it all.

export interface PhoneOfflineCharacterContext {
  id: string;
  stableInstruction: string;
  beginDialogs: Array<{ role: 'user' | 'model'; text: string }>;
  roleMemory: string;
  chatMemory: string;
  autoMemory: string;
  hasAutoMemoryItems: boolean;
  summary: string;
  /** The PC's extra request parameters for her model (temperature, max_tokens…), parsed. */
  requestParams: Record<string, unknown>;
  /** What was on her mind when the phone synced (cognition, handoff, growth), as the PC adds it. */
  innerNote: string;
}

export interface PhoneOfflineContext {
  characters: PhoneOfflineCharacterContext[];
  globalKnowledge: string;
  memoryDepth: number;
  reminder: string;
  sharedUserMemory: string;
  timeAwareness: boolean;
}

/** Same pieces as the PC's per-reply inner note (chatResponseTurnUtils.ts), at sync time. */
function innerNoteFor(config: PetConfig, petId: string) {
  const now = Date.now();
  const cognition = config.settings.lifeCompanion?.characterCognitionEnabled === false ? null : readCharacterCognition(petId);
  return [
    cognition ? describeCognitionForReply(cognition, now) : '',
    describeHandoffForReply(readHandoffRecord(petId), now),
    growthNoteFor(petId),
  ].filter(Boolean).join('\n\n');
}

export function buildPhoneOfflineContext(config: PetConfig): PhoneOfflineContext {
  const characters = getDesktopPetSlots(config).filter((slot) => slot.enabled).map((slot) => {
    const personality = slot.personality;
    const settings = settingsForPet(config.settings, slot.id);
    return {
      // The phone talks in the main session: side-session memories stay off it (sessionMemory.ts).
      autoMemory: formatCharacterMemoryItemsForPrompt(personality.memoryState && viewMemoryStateForSession(personality.memoryState, MAIN_CHAT_SESSION_ID)),
      beginDialogs: buildPersonaBeginDialogMessages(personality).map((message) => ({ role: message.role, text: message.text })),
      chatMemory: stripLegacyGroupMemory(personality.chatHistoryMemory ?? ''),
      hasAutoMemoryItems: Boolean(personality.memoryState?.items.length),
      id: slot.id,
      roleMemory: personality.userMemory ?? '',
      stableInstruction: buildCharacterReplyStableInstruction(personality, settings),
      summary: personality.memoryState?.summary?.text ?? '',
      requestParams: parseModelRequestParams(settings.customModelRequestParams ?? []).params,
      innerNote: innerNoteFor(config, slot.id),
    };
  });
  return {
    characters,
    globalKnowledge: config.settings.globalKnowledgeBase ?? '',
    memoryDepth: Number(config.settings.memoryDepth) || 8192,
    reminder: RELATIONSHIP_PERSPECTIVE_REMINDER,
    sharedUserMemory: formatSharedUserMemoryForPrompt(settingsForSession(config.settings, MAIN_CHAT_SESSION_ID).sharedUserMemory),
    timeAwareness: isRealWorldTimeAwarenessEnabled(config.settings),
  };
}
