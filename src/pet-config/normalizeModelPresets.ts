import { normalizeLive2DRuntimeProfileConfig } from '../pet-runtime/live2d/live2dRuntimeProfile';
import { normalizeVideoEmotionFolderAliases } from '../pet-runtime/video2d/videoLibraryEmotionFolders';
import type { PetModelMotionAssetFormat, PetModelMotionBinding, PetModelMotionKey, PetModelPreset } from '../types';
import { GIF_MODEL_URL_PATTERN, normalizeModelType, VIDEO_MODEL_URL_PATTERN } from './normalizeValues';

// The user's own models and the motions bound to them.

const VALID_PET_MODEL_MOTION_KEYS = new Set<PetModelMotionKey>([
  'idle',
  'moving',
  'walking',
  'running',
  'swimming',
  'eating',
  'happy',
  'sad',
  'sleeping',
  'hover-head',
  'hover-body',
  'hover-hand-left',
  'hover-hand-right',
]);

const VALID_PET_MODEL_MOTION_FORMATS = new Set<PetModelMotionAssetFormat>([
  'exp3',
  'fbx',
  'glb',
  'gltf',
  'motion3',
  'vmd',
  'vrma',
]);
const MAX_NORMALIZED_MOTION_DURATION_MS = 120000;

function normalizeMotionDurationMs(value: unknown) {
  const numericValue = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return undefined;
  }

  return Math.min(MAX_NORMALIZED_MOTION_DURATION_MS, Math.max(1, Math.round(numericValue)));
}

function normalizeCustomModelMotionBindings(
  input: PetModelMotionBinding[] | undefined | null,
) {
  if (!Array.isArray(input)) {
    return [] as PetModelMotionBinding[];
  }

  return input
    .filter((binding) => (
      binding
      && typeof binding.id === 'string'
      && typeof binding.name === 'string'
      && typeof binding.sourceUrl === 'string'
      && typeof binding.motionKey === 'string'
      && typeof binding.format === 'string'
    ))
    .map((binding, index) => {
      const motionKey = VALID_PET_MODEL_MOTION_KEYS.has(binding.motionKey)
        ? binding.motionKey
        : 'idle';
      const format = VALID_PET_MODEL_MOTION_FORMATS.has(binding.format)
        ? binding.format
        : 'vrma';
      const rawKind = binding.kind === 'expression' || binding.kind === 'motion'
        ? binding.kind
        : 'motion';
      const kind = format === 'exp3'
        ? 'expression'
        : rawKind;
      const durationMs = normalizeMotionDurationMs(binding.durationMs);

      return {
        clipNames: Array.isArray(binding.clipNames)
          ? Array.from(new Set(
            binding.clipNames
              .filter((clipName): clipName is string => typeof clipName === 'string')
              .map((clipName) => clipName.trim())
              .filter(Boolean),
          ))
          : [],
        durationMs,
        format,
        id: binding.id.trim(),
        kind,
        motionKey,
        name: binding.name.trim() || `动作 ${index + 1}`,
        semanticAliases: Array.isArray(binding.semanticAliases)
          ? Array.from(new Set(
            binding.semanticAliases
              .filter((alias): alias is string => typeof alias === 'string')
              .map((alias) => alias.trim())
              .filter(Boolean),
          ))
          : [],
        semanticDescription: typeof binding.semanticDescription === 'string'
          ? binding.semanticDescription.trim()
          : '',
        semanticTags: Array.isArray(binding.semanticTags)
          ? Array.from(new Set(
            binding.semanticTags
              .filter((tag): tag is string => typeof tag === 'string')
              .map((tag) => tag.trim())
              .filter(Boolean),
          ))
          : [],
        sourceUrl: binding.sourceUrl.trim(),
      } satisfies PetModelMotionBinding;
    })
    .filter((binding) => binding.id.length > 0 && binding.sourceUrl.length > 0);
}

export function normalizeCustomModelPresets(input: PetModelPreset[] | undefined | null) {
  if (!Array.isArray(input)) {
    return [] as PetModelPreset[];
  }

  return input
    .filter((preset) => preset && typeof preset.id === 'string' && typeof preset.url === 'string')
    .map((preset, index) => {
      const normalizedUrl = preset.url.trim();

      return {
        id: preset.id.trim(),
        name: typeof preset.name === 'string' && preset.name.trim()
          ? preset.name.trim()
          : `自定义模型 ${index + 1}`,
        type: VIDEO_MODEL_URL_PATTERN.test(normalizedUrl) || GIF_MODEL_URL_PATTERN.test(normalizedUrl) ? '2d' : normalizeModelType(preset.type),
        url: normalizedUrl,
        sequenceFrames: Array.isArray(preset.sequenceFrames)
          ? Array.from(new Set(
              preset.sequenceFrames
                .filter((frameUrl): frameUrl is string => typeof frameUrl === 'string')
                .map((frameUrl) => frameUrl.trim())
                .filter(Boolean),
            ))
          : undefined,
        sequenceAssetFolder: typeof preset.sequenceAssetFolder === 'string'
          && preset.sequenceAssetFolder.trim()
          ? preset.sequenceAssetFolder
              .trim()
              .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
              .replace(/[. ]+$/u, '')
              .slice(0, 80)
          : undefined,
        renderKind: GIF_MODEL_URL_PATTERN.test(normalizedUrl) || preset.renderKind === 'gif'
          ? 'gif'
          : VIDEO_MODEL_URL_PATTERN.test(normalizedUrl) || preset.renderKind === 'video' ? 'video' : undefined,
        randomVideoPlaybackEnabled: preset.randomVideoPlaybackEnabled === true,
        videoLibraryRootPath: typeof preset.videoLibraryRootPath === 'string' && preset.videoLibraryRootPath.trim()
          ? preset.videoLibraryRootPath.trim()
          : undefined,
        videoEmotionFolderAliases: normalizeVideoEmotionFolderAliases(preset.videoEmotionFolderAliases),
        builtIn: false,
        videoItemBindings: Array.isArray(preset.videoItemBindings)
          ? preset.videoItemBindings.filter((binding) => (
              typeof binding?.appearanceId === 'string' && binding.appearanceId.trim().length > 0
              && typeof binding?.folderPath === 'string' && binding.folderPath.trim().length > 0
            )).map((binding) => ({
              appearanceId: binding.appearanceId.trim(),
              folderPath: binding.folderPath.trim(),
            }))
          : undefined,
        live2dRuntimeProfile: normalizeLive2DRuntimeProfileConfig(preset.live2dRuntimeProfile) ?? undefined,
        motionBindings: normalizeCustomModelMotionBindings(preset.motionBindings),
      } satisfies PetModelPreset;
    })
    .filter((preset) => preset.id.length > 0 && preset.url.length > 0);
}
