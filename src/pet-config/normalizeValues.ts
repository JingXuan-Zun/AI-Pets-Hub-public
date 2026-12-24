import { DEFAULT_CONFIG } from '../constants';
import type { FolderItem, ModelType, PetConfig } from '../types';

// One saved value → a valid one.

export const VALID_PET_ACTIONS = new Set([
  'IDLE',
  'EATING',
  'HAPPY',
  'SAD',
  'SLEEPING',
  'WALKING',
  'RUNNING',
  'SWIMMING',
]);

const VALID_MODEL_TYPES = new Set<ModelType>(['2d', '3d', 'live2d']);

const MIN_NORMALIZED_PET_SCALE = 0.5;
const MAX_NORMALIZED_2D_PET_SCALE = 3;
const MAX_NORMALIZED_LIVE2D_PET_SCALE = 4;
const MAX_NORMALIZED_3D_PET_SCALE = 6;
export const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const VIDEO_MODEL_URL_PATTERN = /\.(?:webm|mp4|m4v|mov)(?:[?#].*)?$/iu;
export const GIF_MODEL_URL_PATTERN = /\.gif(?:[?#].*)?$/iu;

export function normalizeModelType(value: unknown): ModelType {
  return typeof value === 'string' && VALID_MODEL_TYPES.has(value as ModelType)
    ? value as ModelType
    : '2d';
}

function resolveMaxNormalizedPetScale(modelType: PetConfig['modelType']) {
  if (modelType === '3d') {
    return MAX_NORMALIZED_3D_PET_SCALE;
  }
  return modelType === 'live2d'
    ? MAX_NORMALIZED_LIVE2D_PET_SCALE
    : MAX_NORMALIZED_2D_PET_SCALE;
}

export function normalizePetScale(
  value: unknown,
  modelType: PetConfig['modelType'],
  fallback: number,
) {
  const numericValue = typeof value === 'number' ? value : Number(value);
  const fallbackValue = Number.isFinite(fallback) ? fallback : DEFAULT_CONFIG.scale;
  const safeValue = Number.isFinite(numericValue) ? numericValue : fallbackValue;
  const clampedValue = Math.min(
    resolveMaxNormalizedPetScale(modelType),
    Math.max(MIN_NORMALIZED_PET_SCALE, safeValue),
  );

  return Number(clampedValue.toFixed(2));
}

export function normalizeHiddenBuiltinModelPresetIds(value: unknown) {
  if (!Array.isArray(value)) {
    return DEFAULT_CONFIG.settings.hiddenBuiltinModelPresetIds;
  }

  return Array.from(new Set(
    value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean),
  ));
}

export function normalizeChatAvatarUrl(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeTrimmedSettingString(
  value: unknown,
  fallback: string,
) {
  return typeof value === 'string' ? value.trim() : fallback;
}

export function normalizeFolders(input: FolderItem[] | undefined | null) {
  if (!Array.isArray(input)) {
    return DEFAULT_CONFIG.folders.map((folder) => ({
      ...folder,
      position: { ...folder.position },
      appearanceId: folder.appearanceId ?? null,
    }));
  }

  return input
    .filter((folder) => folder && typeof folder.id === 'string')
    .map((folder, index) => {
      const fallbackFolder = DEFAULT_CONFIG.folders[index] ?? DEFAULT_CONFIG.folders[0];

      return {
        id: folder.id,
        name: typeof folder.name === 'string' && folder.name.trim().length > 0
          ? folder.name
          : (fallbackFolder?.name ?? `食物 ${index + 1}`),
        position: {
          x: Number.isFinite(folder.position?.x) ? folder.position.x : (fallbackFolder?.position.x ?? 0),
          y: Number.isFinite(folder.position?.y) ? folder.position.y : (fallbackFolder?.position.y ?? 0),
        },
        appearanceId: typeof folder.appearanceId === 'string' ? folder.appearanceId : null,
        interactionType: folder.interactionType === 'toy' ? ('toy' as const) : undefined,
      };
    });
}
