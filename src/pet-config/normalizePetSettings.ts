import { migrateAgentMemoryLines } from '../character-memory/sharedUserMemory';
import {
  clampChatAvatarDisplaySize,
  clampChatBackgroundImageSize,
  clampChatBackgroundImageVisibility,
  clampChatBubbleTransparency,
  clampUiGlassTransparency,
} from '../chatAppearanceSettings';
import { normalizeComfyUiSettings } from '../comfyui/comfyUiSettings';
import { DEFAULT_BROWSER_TTS_API_URL, DEFAULT_CONFIG } from '../constants';
import { normalizeDevAgentSettings } from '../dev-agent/devAgentSettings';
import { normalizeExpressionReplySettings } from '../expression/expressionSettings';
import { normalizeGameCompanionObservationInterval } from '../gameCompanionSettings';
import { normalizeInteractiveDialogueSettings } from '../interactiveDialogueSettings';
import { migrateLegacyAgentRuntimeSettings } from '../legacyPetConfigMigration';
import { normalizeLifeCompanionSettings } from '../life-companion/lifeCompanionSettings';
import { normalizeModelCapabilities, normalizeModelRequestParams } from '../modelProviderSettings';
import { normalizeProductivitySettings } from '../productivity/productivitySettings';
import { normalizeQqBridgeSettings } from '../qq-bridge/qqBridgeSettings';
import { normalizeApiProfiles, normalizePetApiProfiles } from '../settings/apiProfiles';
import type { ActivityDisplayId, PetConfig } from '../types';
import { normalizeVisionMode, normalizeVisionModelProvider } from '../visionModelSettings';
import { normalizeGptSovitsSeed } from '../voice/gptSovitsDefaults';
import { clampSpeechPlaybackRate } from '../voice/speechPlaybackRate';
import { normalizeWebLearningSettings } from '../web-learning/webLearningSettings';
import { normalizeWeixinBridgeSettings } from '../weixin-bridge/weixinBridgeSettings';
import { normalizeWorkTaskSettings } from '../work-tasks/workTaskSettings';
import {
  normalizeBrowserSearchDebugPort,
  normalizeBrowserSearchEngine,
  normalizeBrowserSearchUrlTemplate,
  normalizeChatBracketOuterTextColor,
  normalizeChatFontSize,
  normalizeChatFontWeight,
  normalizeChatUserDisplayId,
  normalizeChatUserDisplayName,
  normalizeCustomWebSearchQueryParam,
  normalizeGroupChatTurnDelayMs,
  normalizeLocalTtsRandomSeed,
  normalizeLocalTtsVoiceToneStability,
  normalizeNeuralPersonaProviderTimeout,
} from './normalizeSettingValues';
import { normalizeChatAvatarUrl, normalizeHiddenBuiltinModelPresetIds, normalizeTrimmedSettingString } from './normalizeValues';

// Every setting of the app, one line each: a new setting gets its line here.

// Turns whatever was saved (old versions, hand edits, missing parts) into a complete, valid config.
// The parts are in src/pet-config/: single values, personality, model presets, companion pets, settings.

/** `legacyPersonality`: web search used to be chosen per character; its choice still counts when there is no setting. */
export function normalizePetSettings(
  rawSettings: Partial<PetConfig['settings']> & Record<string, unknown>,
  legacyPersonality: Partial<PetConfig>['personality'],
): PetConfig['settings'] {
  // The retired Agent global memory lived as "Agent memory ..." lines in the global
  // knowledge base; it now belongs to the shared “关于你” memory.
  const sharedMemoryMigration = migrateAgentMemoryLines({
    globalKnowledgeBase: typeof rawSettings.globalKnowledgeBase === 'string'
      ? rawSettings.globalKnowledgeBase
      : DEFAULT_CONFIG.settings.globalKnowledgeBase,
    sharedUserMemory: rawSettings.sharedUserMemory,
  });
  const {
    activeSettings: activeRawSettings,
    legacyAgentRuntimeMode,
  } = migrateLegacyAgentRuntimeSettings(rawSettings);
  void legacyAgentRuntimeMode;
  const legacyLocalTtsLockVoiceTone = typeof rawSettings.localTtsLockVoiceTone === 'boolean'
    ? rawSettings.localTtsLockVoiceTone
    : DEFAULT_CONFIG.settings.localTtsLockVoiceTone;
  const localTtsVoiceToneStability = normalizeLocalTtsVoiceToneStability(
    rawSettings.localTtsVoiceToneStability,
    legacyLocalTtsLockVoiceTone,
  );
  const localTtsRandomSeed = normalizeLocalTtsRandomSeed(rawSettings.localTtsRandomSeed);
  const legacyVoiceProvider = (() => {
    const nextValue = (rawSettings as Record<string, unknown>).voiceProvider;
    if (nextValue === 'custom') {
      return 'api';
    }

    return nextValue === 'local' || nextValue === 'api' || nextValue === 'browser'
      ? nextValue
      : undefined;
  })();

  return {
    ...DEFAULT_CONFIG.settings,
    ...activeRawSettings,
    llmProvider: rawSettings.llmProvider === 'gemini' ? 'gemini' : 'openai',
    agentRuntimeProvider: rawSettings.agentRuntimeProvider === 'deepseek-harness'
      ? 'deepseek-harness'
      : 'native',
    deepseekHarnessPythonPath: normalizeTrimmedSettingString(rawSettings.deepseekHarnessPythonPath, ''),
    deepseekHarnessWorkspace: normalizeTrimmedSettingString(rawSettings.deepseekHarnessWorkspace, ''),
    deepseekHarnessHome: normalizeTrimmedSettingString(rawSettings.deepseekHarnessHome, ''),
    // DeepSeek's API now names its flash model `deepseek-flash` (V4.1 Flash); the old default
    // `deepseek-v4-flash` is an alias that may be dropped, so a saved old default moves over.
    deepseekHarnessModel: ((value) => (value === 'deepseek-v4-flash' ? 'deepseek-flash' : value))(
      normalizeTrimmedSettingString(rawSettings.deepseekHarnessModel, 'deepseek-flash') || 'deepseek-flash',
    ),
    deepseekHarnessBaseUrl: normalizeTrimmedSettingString(rawSettings.deepseekHarnessBaseUrl, ''),
    deepseekHarnessApiKey: normalizeTrimmedSettingString(rawSettings.deepseekHarnessApiKey, ''),
    avatar3dRuntimeBackend: rawSettings.avatar3dRuntimeBackend === 'unity'
      ? 'unity'
      : DEFAULT_CONFIG.settings.avatar3dRuntimeBackend,
    activityAreaLimitEnabled: typeof rawSettings.activityAreaLimitEnabled === 'boolean'
      ? rawSettings.activityAreaLimitEnabled
      : DEFAULT_CONFIG.settings.activityAreaLimitEnabled,
    activityBorderVisible: typeof rawSettings.activityBorderVisible === 'boolean'
      ? rawSettings.activityBorderVisible
      : DEFAULT_CONFIG.settings.activityBorderVisible,
    desktopIconInteractionEnabled: typeof rawSettings.desktopIconInteractionEnabled === 'boolean'
      ? rawSettings.desktopIconInteractionEnabled
      : DEFAULT_CONFIG.settings.desktopIconInteractionEnabled,
    desktopMouseInteractionEnabled: typeof rawSettings.desktopMouseInteractionEnabled === 'boolean'
      ? rawSettings.desktopMouseInteractionEnabled
      : DEFAULT_CONFIG.settings.desktopMouseInteractionEnabled,
    globalKnowledgeBase: sharedMemoryMigration.globalKnowledgeBase,
    sharedUserMemory: sharedMemoryMigration.sharedUserMemory,
    productivity: normalizeProductivitySettings(rawSettings.productivity),
    workTasks: normalizeWorkTaskSettings(rawSettings.workTasks),
    devAgent: normalizeDevAgentSettings(rawSettings.devAgent),
    devAgentApiKey: typeof rawSettings.devAgentApiKey === 'string' ? rawSettings.devAgentApiKey : '',
    comfyUi: normalizeComfyUiSettings(rawSettings.comfyUi),
    comfyUiApiKey: typeof rawSettings.comfyUiApiKey === 'string' ? rawSettings.comfyUiApiKey : '',
    qqBridge: normalizeQqBridgeSettings(rawSettings.qqBridge),
    weixinBridge: normalizeWeixinBridgeSettings(rawSettings.weixinBridge),
    webLearning: normalizeWebLearningSettings(rawSettings.webLearning),
    qqBridgeAccessToken: typeof rawSettings.qqBridgeAccessToken === 'string' ? rawSettings.qqBridgeAccessToken : '',
    geminiApiKey: normalizeTrimmedSettingString(
      rawSettings.geminiApiKey,
      DEFAULT_CONFIG.settings.geminiApiKey,
    ),
    geminiApiUrl: normalizeTrimmedSettingString(
      rawSettings.geminiApiUrl,
      DEFAULT_CONFIG.settings.geminiApiUrl,
    ),
    customModelCapabilities: normalizeModelCapabilities(rawSettings.customModelCapabilities),
    customModelRequestParams: normalizeModelRequestParams(rawSettings.customModelRequestParams),
    apiProfiles: normalizeApiProfiles(rawSettings.apiProfiles),
    petApiProfiles: normalizePetApiProfiles(rawSettings.petApiProfiles),
    neuralPersonaModelTagSuggestionsEnabled:
      rawSettings.neuralPersonaModelTagSuggestionsEnabled === true,
    neuralPersonaPrivateProviderDataConsent:
      rawSettings.neuralPersonaPrivateProviderDataConsent === true,
    neuralPersonaProviderDataEgressConsent:
      rawSettings.neuralPersonaProviderDataEgressConsent === true,
    neuralPersonaProviderTimeoutMs: normalizeNeuralPersonaProviderTimeout(
      rawSettings.neuralPersonaProviderTimeoutMs,
    ),
    neuralPersonaSemanticRetrievalEnabled:
      rawSettings.neuralPersonaSemanticRetrievalEnabled === true,
    visionMode: normalizeVisionMode(rawSettings.visionMode),
    visionModelProvider: normalizeVisionModelProvider(rawSettings.visionModelProvider),
    visionLlmModel: normalizeTrimmedSettingString(
      rawSettings.visionLlmModel,
      DEFAULT_CONFIG.settings.visionLlmModel,
    ) || DEFAULT_CONFIG.settings.visionLlmModel,
    visionCustomApiUrl: normalizeTrimmedSettingString(
      rawSettings.visionCustomApiUrl,
      DEFAULT_CONFIG.settings.visionCustomApiUrl,
    ),
    visionCustomApiKey: normalizeTrimmedSettingString(
      rawSettings.visionCustomApiKey,
      DEFAULT_CONFIG.settings.visionCustomApiKey,
    ),
    gameCompanionObservationIntervalMs: normalizeGameCompanionObservationInterval(
      rawSettings.gameCompanionObservationIntervalMs,
    ),
    gameCompanionGameName: normalizeTrimmedSettingString(rawSettings.gameCompanionGameName, ''),
    gameCompanionGameDescription: normalizeTrimmedSettingString(rawSettings.gameCompanionGameDescription, ''),
    visionCustomModelName: normalizeTrimmedSettingString(
      rawSettings.visionCustomModelName,
      DEFAULT_CONFIG.settings.visionCustomModelName,
    ) || DEFAULT_CONFIG.settings.visionCustomModelName,
    visionCustomModelRequestParams: normalizeModelRequestParams(rawSettings.visionCustomModelRequestParams),
    hiddenBuiltinModelPresetIds: normalizeHiddenBuiltinModelPresetIds(rawSettings.hiddenBuiltinModelPresetIds),
    chatAvatarsEnabled: typeof rawSettings.chatAvatarsEnabled === 'boolean'
      ? rawSettings.chatAvatarsEnabled
      : DEFAULT_CONFIG.settings.chatAvatarsEnabled,
    chatAvatarSize: clampChatAvatarDisplaySize(
      rawSettings.chatAvatarSize,
      DEFAULT_CONFIG.settings.chatAvatarSize,
    ),
    chatBackgroundImageEnabled: typeof rawSettings.chatBackgroundImageEnabled === 'boolean'
      ? rawSettings.chatBackgroundImageEnabled
      : DEFAULT_CONFIG.settings.chatBackgroundImageEnabled,
    chatBackgroundImageUrl: normalizeChatAvatarUrl(rawSettings.chatBackgroundImageUrl),
    chatBackgroundImageSize: clampChatBackgroundImageSize(
      rawSettings.chatBackgroundImageSize,
      DEFAULT_CONFIG.settings.chatBackgroundImageSize,
    ),
    chatBackgroundImageVisibility: clampChatBackgroundImageVisibility(
      rawSettings.chatBackgroundImageVisibility,
      DEFAULT_CONFIG.settings.chatBackgroundImageVisibility,
    ),
    chatUserDisplayName: normalizeChatUserDisplayName(rawSettings.chatUserDisplayName),
    chatUserDisplayId: normalizeChatUserDisplayId(rawSettings.chatUserDisplayId),
    chatUserAvatarUrl: normalizeChatAvatarUrl(rawSettings.chatUserAvatarUrl),
    webSearchEnabled: typeof rawSettings.webSearchEnabled === 'boolean'
      ? rawSettings.webSearchEnabled
      : (typeof legacyPersonality?.webSearchEnabled === 'boolean'
        ? legacyPersonality.webSearchEnabled
        : DEFAULT_CONFIG.settings.webSearchEnabled),
    webLearningEnabled: typeof rawSettings.webLearningEnabled === 'boolean'
      ? rawSettings.webLearningEnabled
      : (typeof legacyPersonality?.webLearningEnabled === 'boolean'
        ? legacyPersonality.webLearningEnabled
        : DEFAULT_CONFIG.settings.webLearningEnabled),
    webSearchProvider: rawSettings.webSearchProvider === 'browser'
      || rawSettings.webSearchProvider === 'custom'
      || rawSettings.webSearchProvider === 'tavily'
      || rawSettings.webSearchProvider === 'serper'
      || rawSettings.webSearchProvider === 'brave'
      || rawSettings.webSearchProvider === 'gemini'
      ? rawSettings.webSearchProvider
      : DEFAULT_CONFIG.settings.webSearchProvider,
    browserSearchBrowserPath: typeof rawSettings.browserSearchBrowserPath === 'string'
      ? rawSettings.browserSearchBrowserPath
      : DEFAULT_CONFIG.settings.browserSearchBrowserPath,
    browserSearchDebugPort: normalizeBrowserSearchDebugPort(rawSettings.browserSearchDebugPort),
    browserSearchEngine: normalizeBrowserSearchEngine(rawSettings.browserSearchEngine),
    browserSearchUrlTemplate: normalizeBrowserSearchUrlTemplate(rawSettings.browserSearchUrlTemplate),
    tavilyApiKey: typeof rawSettings.tavilyApiKey === 'string'
      ? rawSettings.tavilyApiKey
      : DEFAULT_CONFIG.settings.tavilyApiKey,
    serperApiKey: typeof rawSettings.serperApiKey === 'string'
      ? rawSettings.serperApiKey
      : DEFAULT_CONFIG.settings.serperApiKey,
    braveSearchApiKey: typeof rawSettings.braveSearchApiKey === 'string'
      ? rawSettings.braveSearchApiKey
      : DEFAULT_CONFIG.settings.braveSearchApiKey,
    customWebSearchUrl: typeof rawSettings.customWebSearchUrl === 'string'
      ? rawSettings.customWebSearchUrl
      : DEFAULT_CONFIG.settings.customWebSearchUrl,
    customWebSearchApiKey: typeof rawSettings.customWebSearchApiKey === 'string'
      ? rawSettings.customWebSearchApiKey
      : DEFAULT_CONFIG.settings.customWebSearchApiKey,
    customWebSearchMethod: rawSettings.customWebSearchMethod === 'post'
      ? 'post'
      : DEFAULT_CONFIG.settings.customWebSearchMethod,
    customWebSearchQueryParam: normalizeCustomWebSearchQueryParam(rawSettings.customWebSearchQueryParam),
    interactiveDialogueDisplayId: rawSettings.interactiveDialogueDisplayId === 'activity'
      ? 'activity'
      : rawSettings.interactiveDialogueDisplayId === 'primary'
        ? ('primary' satisfies ActivityDisplayId)
        : typeof rawSettings.interactiveDialogueDisplayId === 'string'
          && /^\d+$/.test(rawSettings.interactiveDialogueDisplayId.trim())
          ? (rawSettings.interactiveDialogueDisplayId.trim() as ActivityDisplayId)
          : DEFAULT_CONFIG.settings.interactiveDialogueDisplayId,
    interactiveDialogue: normalizeInteractiveDialogueSettings(rawSettings.interactiveDialogue),
    lifeCompanion: normalizeLifeCompanionSettings(rawSettings.lifeCompanion),
    speechExpressivePunctuationEnabled: typeof rawSettings.speechExpressivePunctuationEnabled === 'boolean'
      ? rawSettings.speechExpressivePunctuationEnabled
      : DEFAULT_CONFIG.settings.speechExpressivePunctuationEnabled,
    localTtsVoiceToneStability,
    localTtsLockVoiceTone: localTtsVoiceToneStability > 0,
    localTtsRandomSeed,
    speechPlaybackRate: clampSpeechPlaybackRate(rawSettings.speechPlaybackRate),
    ttsProvider: rawSettings.ttsProvider ?? legacyVoiceProvider ?? DEFAULT_CONFIG.settings.ttsProvider,
    sttProvider: rawSettings.sttProvider ?? DEFAULT_CONFIG.settings.sttProvider,
    voiceInputMode: rawSettings.voiceInputMode === 'conversation' ? 'conversation' : 'single',
    voiceConversationIdleTimeoutSec: Number.isFinite(Number(rawSettings.voiceConversationIdleTimeoutSec))
      ? Math.min(600, Math.max(10, Math.round(Number(rawSettings.voiceConversationIdleTimeoutSec))))
      : DEFAULT_CONFIG.settings.voiceConversationIdleTimeoutSec,
    voiceWakeEnabled: rawSettings.voiceWakeEnabled === true,
    voiceWakeWords: normalizeTrimmedSettingString(rawSettings.voiceWakeWords, ''),
    voiceConversationOpenChat: rawSettings.voiceConversationOpenChat !== false,
    gptSovitsModelId: normalizeTrimmedSettingString(rawSettings.gptSovitsModelId, ''),
    gptSovitsDevice: rawSettings.gptSovitsDevice === 'cuda' || rawSettings.gptSovitsDevice === 'cpu'
      ? rawSettings.gptSovitsDevice
      : DEFAULT_CONFIG.settings.gptSovitsDevice,
    gptSovitsApiUrl: normalizeTrimmedSettingString(rawSettings.gptSovitsApiUrl, '') || DEFAULT_CONFIG.settings.gptSovitsApiUrl,
    gptSovitsSeed: normalizeGptSovitsSeed(rawSettings.gptSovitsSeed),
    apiTtsProtocol: rawSettings.apiTtsProtocol === 'gemini' ? 'gemini' : DEFAULT_CONFIG.settings.apiTtsProtocol,
    apiSttProtocol: rawSettings.apiSttProtocol === 'gemini' ? 'gemini' : DEFAULT_CONFIG.settings.apiSttProtocol,
    browserTtsApiUrl: typeof rawSettings.browserTtsApiUrl === 'string'
      ? rawSettings.browserTtsApiUrl.trim() || DEFAULT_BROWSER_TTS_API_URL
      : DEFAULT_CONFIG.settings.browserTtsApiUrl,
    browserTtsApiKey: typeof rawSettings.browserTtsApiKey === 'string'
      ? rawSettings.browserTtsApiKey.trim()
      : DEFAULT_CONFIG.settings.browserTtsApiKey,
    browserTtsLanguage: typeof rawSettings.browserTtsLanguage === 'string'
      ? rawSettings.browserTtsLanguage.trim() || DEFAULT_CONFIG.settings.browserTtsLanguage
      : DEFAULT_CONFIG.settings.browserTtsLanguage,
    chatBracketOuterTextColor: normalizeChatBracketOuterTextColor(rawSettings.chatBracketOuterTextColor),
    chatFontWeight: normalizeChatFontWeight(rawSettings.chatFontWeight),
    chatFontSize: normalizeChatFontSize(rawSettings.chatFontSize),
    chatBubbleTransparency: clampChatBubbleTransparency(rawSettings.chatBubbleTransparency),
    uiGlassTransparency: clampUiGlassTransparency(rawSettings.uiGlassTransparency),
    chatBubbleEnabled: rawSettings.chatBubbleEnabled !== false,
    chatStreamingEnabled: rawSettings.chatStreamingEnabled !== false,
    chatQuickReplyEnabled: rawSettings.chatQuickReplyEnabled !== false,
    expressionReply: normalizeExpressionReplySettings(rawSettings.expressionReply),
    groupChatTurnDelayMs: normalizeGroupChatTurnDelayMs(rawSettings.groupChatTurnDelayMs),
  };
}
