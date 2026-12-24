import { clampChatFontSize, clampChatFontWeight } from '../chatAppearanceSettings';
import { normalizeGroupChatSpeedDelay } from '../components/chat/group/groupChatSpeed';
import { DEFAULT_CONFIG } from '../constants';
import { HEX_COLOR_PATTERN } from './normalizeValues';

// One saved setting → a valid one.

export function normalizeLocalTtsVoiceToneStability(
  value: unknown,
  fallbackEnabled: boolean,
) {
  const numericValue = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numericValue)) {
    return fallbackEnabled ? 100 : 0;
  }

  return Math.min(100, Math.max(0, Math.round(numericValue)));
}

export function normalizeNeuralPersonaProviderTimeout(value: unknown) {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric)
    ? Math.min(30_000, Math.max(1_000, Math.round(numeric)))
    : DEFAULT_CONFIG.settings.neuralPersonaProviderTimeoutMs;
}

export function normalizeLocalTtsRandomSeed(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return DEFAULT_CONFIG.settings.localTtsRandomSeed;
  }

  return String(value).replace(/\D+/g, '').slice(0, 10);
}

export function normalizeChatBracketOuterTextColor(value: unknown) {
  if (typeof value !== 'string') {
    return DEFAULT_CONFIG.settings.chatBracketOuterTextColor;
  }

  const normalizedValue = value.trim();
  return HEX_COLOR_PATTERN.test(normalizedValue)
    ? normalizedValue
    : DEFAULT_CONFIG.settings.chatBracketOuterTextColor;
}

export function normalizeChatFontWeight(value: unknown) {
  return clampChatFontWeight(value, DEFAULT_CONFIG.settings.chatFontWeight);
}

export function normalizeChatFontSize(value: unknown) {
  return clampChatFontSize(value, DEFAULT_CONFIG.settings.chatFontSize);
}

export function normalizeGroupChatTurnDelayMs(value: unknown) {
  const numeric = typeof value === 'number' ? value : Number(value);
  return normalizeGroupChatSpeedDelay(numeric);
}

export function normalizeCustomWebSearchQueryParam(value: unknown) {
  if (typeof value !== 'string') {
    return DEFAULT_CONFIG.settings.customWebSearchQueryParam;
  }

  const normalizedValue = value.trim();
  return normalizedValue || DEFAULT_CONFIG.settings.customWebSearchQueryParam;
}

export function normalizeChatUserDisplayName(value: unknown) {
  if (typeof value !== 'string') {
    return DEFAULT_CONFIG.settings.chatUserDisplayName;
  }

  return value.trim();
}

export function normalizeChatUserDisplayId(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return DEFAULT_CONFIG.settings.chatUserDisplayId;
  }

  return String(value).trim();
}

export function normalizeBrowserSearchDebugPort(value: unknown) {
  const numericValue = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numericValue)) {
    return DEFAULT_CONFIG.settings.browserSearchDebugPort;
  }

  return Math.min(65535, Math.max(1024, Math.round(numericValue)));
}

export function normalizeBrowserSearchUrlTemplate(value: unknown) {
  if (typeof value !== 'string') {
    return DEFAULT_CONFIG.settings.browserSearchUrlTemplate;
  }

  const normalizedValue = value.trim();
  if (normalizedValue === 'https://www.bing.com/search?q={query}') {
    return DEFAULT_CONFIG.settings.browserSearchUrlTemplate;
  }

  return normalizedValue || DEFAULT_CONFIG.settings.browserSearchUrlTemplate;
}

export function normalizeBrowserSearchEngine(value: unknown) {
  return value === 'auto'
    || value === 'baidu'
    || value === 'google'
    || value === 'bing'
    || value === 'sogou'
    || value === 'custom'
    ? value
    : DEFAULT_CONFIG.settings.browserSearchEngine;
}
