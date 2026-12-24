import {
  createDefaultCompanionPet,
  DEFAULT_BUILTIN_PET2_WALKING_PET_MODEL_URL,
  DEFAULT_BUILTIN_WALKING_PET_MODEL_URL,
  DEFAULT_CONFIG,
  resolveModelUrlForRuntime,
} from '../constants';
import { MAX_COMPANION_PET_COUNT } from '../desktopPetSlotLimits';
import type { CompanionPetConfig, PetModelPreset } from '../types';
import { normalizePersonality } from './normalizePersonality';
import { normalizeModelType, normalizePetScale, VALID_PET_ACTIONS, VIDEO_MODEL_URL_PATTERN } from './normalizeValues';

export function normalizeCompanionPets(
  input: CompanionPetConfig[] | undefined | null,
  customModelPresets: PetModelPreset[],
) {
  const rawCompanionPets = Array.isArray(input) ? input : DEFAULT_CONFIG.companionPets;
  // Pets are matched by id, never by position: after deleting pet 2, positional matching
  // turned [3, 4, 5] into [3, 3, 4], so pet 5 vanished and pet 3 could not be deleted.
  const rawId = (pet: CompanionPetConfig | null | undefined) => (typeof pet?.id === 'string' ? pet.id.trim() : '');
  const seenIds = new Set<string>();
  const uniqueCompanionPets = rawCompanionPets.filter((pet) => {
    const id = rawId(pet);
    if (!id) return true;
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    return true;
  }).slice(0, MAX_COMPANION_PET_COUNT);
  const createUnusedDefaultPet = (index: number) => {
    for (let slotNumber = 2; ; slotNumber += 1) {
      const candidate = createDefaultCompanionPet(slotNumber, index);
      if (!seenIds.has(candidate.id)) {
        seenIds.add(candidate.id);
        return candidate;
      }
    }
  };

  return uniqueCompanionPets.map((rawPet, index) => {
    const id = rawId(rawPet);
    const fallbackPet = (id ? DEFAULT_CONFIG.companionPets.find((pet) => pet.id === id) : undefined)
      ?? (id ? { ...createDefaultCompanionPet(Number(/^companion-pet-(\d+)$/u.exec(id)?.[1] ?? index + 2), index), id } : createUnusedDefaultPet(index));
    const nextPet = rawPet ?? fallbackPet;
    const nextModelType = VIDEO_MODEL_URL_PATTERN.test(typeof nextPet.modelUrl === 'string' ? nextPet.modelUrl.trim() : '')
      ? '2d'
      : normalizeModelType(nextPet.modelType);
    const normalizedModelUrl = resolveModelUrlForRuntime(nextPet.modelUrl, nextModelType, customModelPresets);
    const shouldUpgradeCompanionPet2Model = (
      fallbackPet.id === 'companion-pet-2'
      && normalizedModelUrl === DEFAULT_BUILTIN_WALKING_PET_MODEL_URL
    );

    return {
      ...fallbackPet,
      ...nextPet,
      id: typeof nextPet.id === 'string' && nextPet.id.trim()
        ? nextPet.id.trim()
        : fallbackPet.id,
      enabled: typeof nextPet.enabled === 'boolean' ? nextPet.enabled : fallbackPet.enabled,
      modelVisible: typeof nextPet.modelVisible === 'boolean' ? nextPet.modelVisible : fallbackPet.modelVisible,
      modelType: nextModelType,
      modelUrl: shouldUpgradeCompanionPet2Model
        ? DEFAULT_BUILTIN_PET2_WALKING_PET_MODEL_URL
        : normalizedModelUrl,
      personality: normalizePersonality(nextPet.personality, fallbackPet.personality),
      scale: normalizePetScale(nextPet.scale, nextModelType, fallbackPet.scale),
      position: {
        x: Number.isFinite(nextPet.position?.x) ? nextPet.position.x : fallbackPet.position.x,
        y: Number.isFinite(nextPet.position?.y) ? nextPet.position.y : fallbackPet.position.y,
      },
      stats: {
        ...fallbackPet.stats,
        ...(nextPet.stats ?? {}),
      },
      currentAction: VALID_PET_ACTIONS.has(nextPet.currentAction)
        ? nextPet.currentAction
        : fallbackPet.currentAction,
      autoMovementEnabled: typeof nextPet.autoMovementEnabled === 'boolean'
        ? nextPet.autoMovementEnabled
        : fallbackPet.autoMovementEnabled,
      pointerLookEnabled: typeof nextPet.pointerLookEnabled === 'boolean'
        ? nextPet.pointerLookEnabled
        : fallbackPet.pointerLookEnabled,
    } satisfies CompanionPetConfig;
  });
}
