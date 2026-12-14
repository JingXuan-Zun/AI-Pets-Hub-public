import { desktopPetChatStore } from '../chatStore';
import { buildScopedChatHistory } from '../components/chat/chatScopedContextUtils';
import { settingsForPet } from '../settings/apiProfiles';
import { createChatMessageId } from '../components/chat/multiPetChat';
import { speakCompanionLine } from '../life-companion/companionLineSpeech';
import { getDesktopPetSlot } from '../multiPetRoster';
import type { PetConfig } from '../types';
import { estimateCostFromText } from './webLearningRules';
import { webLearningStore } from './webLearningStore';

// How online learning speaks: her lines go into her own private chat in her voice; what she says
// is written by the chat model in character, and its cost counts toward the daily limit.

/**
 * A line in her own private chat (not the active character's), spoken in her voice. An invited
 * character speaks inside the learner's chat (scopePetId), right under her report.
 */
export function postLineAs(petId: string, petName: string, text: string, scopePetId?: string) {
  desktopPetChatStore.addMessage({ chatMode: 'single', id: createChatMessageId(`web-learning-${petId}`), petId, petName, role: 'model', text, ...(scopePetId && scopePetId !== petId ? { scopePetId } : {}) });
  speakCompanionLine(text, petId);
}

export async function waitUntilQuiet(maxMs: number) {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    const chat = desktopPetChatStore.getState();
    if (!chat.isTyping && !chat.isSpeaking) return;
    await new Promise((resolve) => { window.setTimeout(resolve, 2000); });
  }
}

export async function askInCharacter(config: PetConfig, petId: string, instruction: string) {
  const slot = getDesktopPetSlot(config, petId);
  const history = buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', petId).slice(-6);
  const { getPetResponseStrict } = await import('../services/geminiService');
  const reply = await getPetResponseStrict(history, instruction, slot?.personality ?? config.personality, { ...settingsForPet(config.settings, petId), webSearchEnabled: false }, 'block', [], AbortSignal.timeout(60_000));
  webLearningStore.addSpend(estimateCostFromText(instruction.length + 4000, reply.length));
  return reply.trim();
}
