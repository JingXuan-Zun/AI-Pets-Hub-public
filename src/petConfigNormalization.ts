import { normalizeDirectedRelationshipRepository } from './character-relationship';
import { DEFAULT_CONFIG, resolveModelUrlForRuntime } from './constants';
import { normalizeFoodAppearances } from './foodAppearances';
import { normalizeGroupMemoryRepository, stripLegacyGroupMemory } from './group-memory';
import { normalizeGroupTopicRepository } from './group-topic';
import { normalizeNeuralMemoryProposals } from './neural-memory/neuralMemoryProposalTypes';
import { normalizeCompanionPets } from './pet-config/normalizeCompanionPets';
import { normalizeCustomModelPresets } from './pet-config/normalizeModelPresets';
import { normalizePersonality } from './pet-config/normalizePersonality';
import { normalizeFolders, normalizeModelType, normalizePetScale, VIDEO_MODEL_URL_PATTERN } from './pet-config/normalizeValues';
import { normalizePetAudioAssets } from './petAudioAssets';
import type { PetConfig } from './types';
import { normalizePetSettings } from './pet-config/normalizePetSettings';

export function normalizePetConfig(input: Partial<PetConfig> | PetConfig | null | undefined): PetConfig {
  const nextConfig = input && typeof input === 'object' ? input : {};
  const rawModelUrl = typeof nextConfig.modelUrl === 'string' ? nextConfig.modelUrl.trim() : '';
  const normalizedModelType = VIDEO_MODEL_URL_PATTERN.test(rawModelUrl)
    ? '2d'
    : normalizeModelType(nextConfig.modelType);
  const normalizedCustomModelPresets = normalizeCustomModelPresets(nextConfig.customModelPresets);
  const rawSettings = (nextConfig.settings ?? {}) as Partial<PetConfig['settings']> & Record<string, unknown>;
  const normalizedPersonality = normalizePersonality(nextConfig.personality, DEFAULT_CONFIG.personality);
  const normalizedCompanionPets = normalizeCompanionPets(
    nextConfig.companionPets,
    normalizedCustomModelPresets,
  );
  const legacyGroupMemories = [
    normalizedPersonality.chatHistoryMemory,
    ...normalizedCompanionPets.map((pet) => pet.personality.chatHistoryMemory),
  ];
  const groupMemoryRepository = normalizeGroupMemoryRepository(
    nextConfig.groupMemoryRepository,
    legacyGroupMemories,
  );
  const groupTopicRepository = normalizeGroupTopicRepository(nextConfig.groupTopicRepository);
  const directedRelationshipRepository = normalizeDirectedRelationshipRepository(
    nextConfig.directedRelationshipRepository,
  );

  return {
    ...DEFAULT_CONFIG,
    ...nextConfig,
    modelType: normalizedModelType,
    modelUrl: resolveModelUrlForRuntime(nextConfig.modelUrl, normalizedModelType, normalizedCustomModelPresets),
    customModelPresets: normalizedCustomModelPresets,
    directedRelationshipRepository,
    groupMemoryRepository,
    groupTopicRepository,
    neuralMemoryProposals: normalizeNeuralMemoryProposals(nextConfig.neuralMemoryProposals),
    personality: {
      ...normalizedPersonality,
      chatHistoryMemory: stripLegacyGroupMemory(normalizedPersonality.chatHistoryMemory),
    },
    companionPets: normalizedCompanionPets.map((pet) => ({
      ...pet,
      personality: {
        ...pet.personality,
        chatHistoryMemory: stripLegacyGroupMemory(pet.personality.chatHistoryMemory),
      },
    })),
    scale: normalizePetScale(nextConfig.scale, normalizedModelType, DEFAULT_CONFIG.scale),
    position: {
      x: Number.isFinite(nextConfig.position?.x) ? nextConfig.position.x : DEFAULT_CONFIG.position.x,
      y: Number.isFinite(nextConfig.position?.y) ? nextConfig.position.y : DEFAULT_CONFIG.position.y,
    },
    stats: {
      ...DEFAULT_CONFIG.stats,
      ...(nextConfig.stats ?? {}),
    },
    folders: normalizeFolders(nextConfig.folders),
    foodAppearances: normalizeFoodAppearances(nextConfig.foodAppearances),
    musicAssets: normalizePetAudioAssets(nextConfig.musicAssets),
    autoMovementEnabled: typeof nextConfig.autoMovementEnabled === 'boolean'
      ? nextConfig.autoMovementEnabled
      : DEFAULT_CONFIG.autoMovementEnabled,
    pointerLookEnabled: typeof nextConfig.pointerLookEnabled === 'boolean'
      ? nextConfig.pointerLookEnabled
      : DEFAULT_CONFIG.pointerLookEnabled,
    settings: normalizePetSettings(rawSettings, nextConfig.personality),
  };
}
