import { applyDesktopPetSlotChanges, getDesktopPetSlots } from '../multiPetRoster';
import type { PetConfig } from '../types';
import { normalizeLifeCompanionSettings } from './lifeCompanionSettings';

// Hunger and tiredness of all characters together (12-29, user): whether they grow by themselves
// (lifeCompanion.hungerEnabled, which before only kept them from saying so), and all of them cared for.

export function doNeedsGrow(config: Pick<PetConfig, 'settings'>) {
  return config.settings.lifeCompanion?.hungerEnabled !== false;
}

export function withNeedsGrowing(config: PetConfig, needsGrow: boolean): PetConfig {
  return { ...config, settings: { ...config.settings, lifeCompanion: { ...normalizeLifeCompanionSettings(config.settings.lifeCompanion), hungerEnabled: needsGrow } } };
}

/** Everyone fed and rested. */
export function careForAllPets(config: PetConfig): PetConfig {
  return getDesktopPetSlots(config).reduce((next, slot) => applyDesktopPetSlotChanges(next, slot.id, { stats: { ...slot.stats, fatigue: 0, hunger: 0 } }), config);
}
