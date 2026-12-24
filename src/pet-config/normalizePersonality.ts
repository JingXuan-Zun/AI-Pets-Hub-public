import { normalizeCharacterMemoryState } from '../character-memory/characterMemoryTypes';
import type { PetConfig } from '../types';
import { clampSpeechPlaybackRate } from '../voice/speechPlaybackRate';
import { normalizeChatAvatarUrl } from './normalizeValues';

export function normalizePersonality(
  input: Partial<PetConfig['personality']> | undefined | null,
  fallback: PetConfig['personality'],
) {
  const beginDialogs = Array.isArray(input?.beginDialogs)
    ? input.beginDialogs
      .map((dialog) => ({
        user: typeof dialog?.user === 'string' ? dialog.user : '',
        assistant: typeof dialog?.assistant === 'string' ? dialog.assistant : '',
      }))
    : fallback.beginDialogs;

  return {
    ...fallback,
    ...(input ?? {}),
    traits: Array.isArray(input?.traits)
      ? input.traits.filter((trait): trait is string => typeof trait === 'string')
      : fallback.traits,
    greeting: typeof input?.greeting === 'string' && input.greeting.trim()
      ? input.greeting
      : (fallback.greeting ?? ''),
    dialogueCompletionPreset: typeof input?.dialogueCompletionPreset === 'string'
      ? input.dialogueCompletionPreset
      : (fallback.dialogueCompletionPreset ?? ''),
    dialogueCompletionPresetEnabled: typeof input?.dialogueCompletionPresetEnabled === 'boolean'
      ? input.dialogueCompletionPresetEnabled
      : fallback.dialogueCompletionPresetEnabled,
    beginDialogs,
    customErrorMessage: typeof input?.customErrorMessage === 'string'
      ? input.customErrorMessage
      : fallback.customErrorMessage,
    chatAvatarUrl: normalizeChatAvatarUrl(input?.chatAvatarUrl ?? fallback.chatAvatarUrl),
    userMemory: typeof input?.userMemory === 'string' ? input.userMemory : fallback.userMemory,
    chatHistoryMemory: typeof input?.chatHistoryMemory === 'string'
      ? input.chatHistoryMemory
      : fallback.chatHistoryMemory,
    // Never inherited from the fallback: memories belong to one character.
    memoryState: normalizeCharacterMemoryState(input?.memoryState),
    knowledgeBase: typeof input?.knowledgeBase === 'string' ? input.knowledgeBase : fallback.knowledgeBase,
    webSearchEnabled: typeof input?.webSearchEnabled === 'boolean'
      ? input.webSearchEnabled
      : fallback.webSearchEnabled,
    webLearningEnabled: typeof input?.webLearningEnabled === 'boolean'
      ? input.webLearningEnabled
      : fallback.webLearningEnabled,
    // Never inherited from the fallback: a new slot must not silently share another character's voice.
    voicePackId: typeof input?.voicePackId === 'string' ? input.voicePackId.trim() : '',
    // Same rule: her own speed is never inherited by another slot.
    ...(typeof input?.speechPlaybackRate === 'number' && Number.isFinite(input.speechPlaybackRate)
      ? { speechPlaybackRate: clampSpeechPlaybackRate(input.speechPlaybackRate) }
      : {}),
    wakeWords: typeof input?.wakeWords === 'string' ? input.wakeWords : '',
  };
}
