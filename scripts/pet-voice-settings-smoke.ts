import assert from 'node:assert/strict';
import { addDesktopPetSlot, getDesktopPetSlots } from '../src/multiPetRoster';
import { type PetConfig } from '../src/types';
import { resolvePetVoiceSettings } from '../src/voice/petVoiceSettings';
import { normalizePetConfig } from '../src/petConfigNormalization';

let cases = 0;
const check = (actual: unknown, expected: unknown, label: string) => { assert.deepEqual(actual, expected, label); cases++; };

// Minimal config: only the fields the slot roster and the voice resolver read.
const personality = (name: string, voicePackId?: string) => ({
  name, traits: [], greeting: '', systemInstruction: '', chatAvatarUrl: '', beginDialogs: [], customErrorMessage: '',
  userMemory: '', chatHistoryMemory: '', knowledgeBase: '', webSearchEnabled: false, webLearningEnabled: false, voicePackId,
});
const base = {
  personality: personality('主角色'),
  companionPets: [],
  settings: { ttsProvider: 'gpt-sovits', gptSovitsModelId: 'xiaoling' },
} as unknown as PetConfig;

const withSlot = addDesktopPetSlot(base);
const companionId = getDesktopPetSlots(withSlot)[1]?.id ?? '';
check(Boolean(companionId), true, 'companion slot added');
check(getDesktopPetSlots(withSlot)[1]?.personality.voicePackId, '', 'a new slot starts on the global voice');

const config = {
  ...withSlot,
  personality: personality('主角色', ' yunxi-lite '),
  companionPets: withSlot.companionPets.map((pet) => ({ ...pet, personality: { ...pet.personality, voicePackId: 'xiaoxiao-lite' } })),
} as PetConfig;
check(resolvePetVoiceSettings(config, 'primary').gptSovitsModelId, 'yunxi-lite', 'primary uses its own pack (trimmed)');
check(resolvePetVoiceSettings(config, companionId).gptSovitsModelId, 'xiaoxiao-lite', 'companion uses its own pack');
check(resolvePetVoiceSettings(config, 'missing-slot').gptSovitsModelId, 'xiaoling', 'unknown slot falls back to global');
check(resolvePetVoiceSettings(config, null).gptSovitsModelId, 'xiaoling', 'no pet falls back to global');
check(config.settings.gptSovitsModelId, 'xiaoling', 'global settings are not mutated');

const followGlobal = { ...config, personality: personality('主角色', '') } as PetConfig;
check(resolvePetVoiceSettings(followGlobal, 'primary'), followGlobal.settings, 'empty pack returns the global settings object');

const edge = { ...config, settings: { ...config.settings, ttsProvider: 'edge' } } as PetConfig;
check(resolvePetVoiceSettings(edge, 'primary'), edge.settings, 'packs only apply to the character voice provider');

// 12-14: each character can have her own speed; the others keep the global one.
{
  const rated = {
    ...config,
    settings: { ...config.settings, speechPlaybackRate: 1 },
    personality: { ...config.personality, speechPlaybackRate: 1.3 },
  } as PetConfig;
  check(resolvePetVoiceSettings(rated, 'primary').speechPlaybackRate, 1.3, 'own speed is used');
  check(resolvePetVoiceSettings(rated, companionId).speechPlaybackRate, 1, 'another character keeps the global speed');
  check(resolvePetVoiceSettings(rated, 'primary').gptSovitsModelId, 'yunxi-lite', 'own pack still applies with own speed');
  const edgeRated = { ...rated, settings: { ...rated.settings, ttsProvider: 'edge' } } as PetConfig;
  check(resolvePetVoiceSettings(edgeRated, 'primary').speechPlaybackRate, 1.3, 'own speed applies to every voice provider');
  check(resolvePetVoiceSettings(edgeRated, 'primary').gptSovitsModelId, 'xiaoling', 'packs still only for the character voice provider');
  const tooFast = { ...rated, personality: { ...rated.personality, speechPlaybackRate: 9 } } as PetConfig;
  check(resolvePetVoiceSettings(tooFast, 'primary').speechPlaybackRate, 1.6, 'own speed is clamped');
  const normalized = normalizePetConfig(rated);
  check(normalized.personality.speechPlaybackRate, 1.3, 'own speed survives saving');
  check('speechPlaybackRate' in normalized.companionPets[0].personality, false, 'a character without her own speed has none after saving');
}
console.log(`pet voice settings passed: ${cases} cases`);
