import { getDesktopPetSlot } from '../multiPetRoster';
import { type PetConfig } from '../types';
import { clampSpeechPlaybackRate } from './speechPlaybackRate';

// Voice settings for one character: her own voice pack when she has one and the character voice
// provider is in use, and her own speech speed when she has one (12-14, user: changing one
// character's speed also changed another's — there was only the global one). Otherwise the
// global settings.
export function resolvePetVoiceSettings(config: PetConfig, petId: string | null | undefined): PetConfig['settings'] {
  const settings = config.settings;
  if (!petId) return settings;
  // Partial configs (tests, early startup) may lack the companion list; then only slot 1 is known.
  const personality = Array.isArray(config.companionPets)
    ? getDesktopPetSlot(config, petId)?.personality
    : (petId === 'primary' ? config.personality : undefined);
  const voicePackId = settings.ttsProvider === 'gpt-sovits' ? personality?.voicePackId?.trim() : '';
  const ownRate = personality?.speechPlaybackRate;
  if (!voicePackId && typeof ownRate !== 'number') return settings;
  return {
    ...settings,
    ...(voicePackId ? { gptSovitsModelId: voicePackId } : {}),
    ...(typeof ownRate === 'number' ? { speechPlaybackRate: clampSpeechPlaybackRate(ownRate, settings.speechPlaybackRate) } : {}),
  };
}
