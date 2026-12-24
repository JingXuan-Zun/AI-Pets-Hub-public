import { describeBackgroundTasksForPrompt } from '../agent/background/backgroundTasks';
import { buildRealWorldTimeSystemInstruction } from '../timeAwareness';
import type { ChatMessage, PetConfig, PetPersonality } from '../types';
import { buildWorkTaskInstruction } from '../work-tasks/workTaskPrompt';
import { buildPersonaRuleContractInstruction, resolvePersonaRulePolicy } from './personaRulePolicy';
import { RELATIONSHIP_PERSPECTIVE_INSTRUCTION, RELATIONSHIP_PERSPECTIVE_REMINDER } from './relationshipPerspectiveRule';
import { buildLongTermMemorySummary, buildUserDefinedRoleMemoryInstruction } from './prompt/memoryContext';
import {
  buildCharacterFewShotInstruction,
  buildCharacterKnowledgeProfileInstruction,
  buildCharacterPersonaLockInstruction,
  buildCharacterPersonaProfileInstruction,
  buildDialogueCompletionPresetInstruction,
  buildFinalPersonaAdherenceInstruction,
} from './prompt/personaInstructions';
import {
  CHARACTER_DIAGRAM_INSTRUCTION,
  CHARACTER_PERSONA_ENFORCEMENT_INSTRUCTION,
  CHARACTER_REPLY_FORMAT_INSTRUCTION,
  CHARACTER_TOOL_PROTOCOL_INSTRUCTION,
} from './prompt/promptRules';

// The character's prompt, put together from its parts (src/services/prompt/): fixed rules, persona,
// memory and knowledge, history. This file only decides what goes in and in which order.

export { buildPersonaBeginDialogMessages } from './prompt/personaInstructions';
export { resolveRoleKnowledgeAttachment } from './prompt/globalKnowledge';
export { selectMemoryEntriesWithinBudget } from './prompt/memoryContext';
export { normalizeChatImageAttachments, buildChatMessagePromptText, buildHistoryMessagePromptText, limitHistoryForPrompt } from './prompt/promptHistory';

function buildWebLearningInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
) {
  if (!settings.webSearchEnabled) {
    return '';
  }

  if (settings.llmProvider !== 'gemini' && settings.webSearchProvider === 'gemini') {
    return [
      '联网设置：',
      '当前角色开启了联网，但当前模型接口不是 Gemini，因此本次请求不会自动调用内置 Google Search 工具。',
    ].join('\n');
  }

  return [
    '联网设置：',
    settings.webLearningEnabled
      ? '当前系统允许联网学习。遇到近期信息、真实世界事实、版本、价格、新闻、人物、地点、产品、资料核对等问题时，可以使用搜索结果补充回答，并把可靠信息融入角色理解。'
      : '当前系统允许联网查询。只有当用户问题明显需要最新或外部信息时才使用搜索结果。',
    '使用联网信息时要保持角色口吻；不要编造来源，不确定时直接说明不确定。',
  ].join('\n');
}

/**
 * Prompt caching (2026-11-05): providers such as DeepSeek bill a repeated request prefix at a
 * fraction of the price, but only up to the first character that differs. The system message
 * used to carry the minute-level clock and the memory summary built from the latest messages,
 * so every turn re-billed the whole history at full price (measured: 41k prompt tokens, 20-40%
 * cached). The stable part (persona, rules) now goes first; what changes per turn goes in
 * `buildCharacterReplyTurnContext`, sent after the history.
 */
export function buildCharacterReplyStableInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
) {
  const personaRulePolicy = resolvePersonaRulePolicy(personality);
  void settings;
  return [
    buildDialogueCompletionPresetInstruction(personality),
    CHARACTER_PERSONA_ENFORCEMENT_INSTRUCTION,
    RELATIONSHIP_PERSPECTIVE_INSTRUCTION,
    buildCharacterPersonaProfileInstruction(personality),
    buildCharacterPersonaLockInstruction(personality),
    buildCharacterKnowledgeProfileInstruction(personality),
    buildCharacterFewShotInstruction(personality),
    CHARACTER_TOOL_PROTOCOL_INSTRUCTION,
    CHARACTER_DIAGRAM_INSTRUCTION,
    personaRulePolicy.mode === 'default' ? CHARACTER_REPLY_FORMAT_INSTRUCTION : '',
    buildFinalPersonaAdherenceInstruction(personality),
    buildPersonaRuleContractInstruction(personality),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What changes from turn to turn: memories, open tasks, web learning, the clock. */
export function buildCharacterReplyTurnContext(
  personality: PetPersonality,
  settings: PetConfig['settings'],
  history: ChatMessage[],
  userInput = '',
) {
  const autoMemorySummary = buildLongTermMemorySummary(history);
  return buildRealWorldTimeSystemInstruction(
    [
      buildUserDefinedRoleMemoryInstruction(personality, settings, autoMemorySummary, userInput, history),
      buildWorkTaskInstruction(settings.workTasks),
      describeBackgroundTasksForPrompt(),
      buildWebLearningInstruction(personality, settings),
      personality.recallNote ?? '',
      personality.cognitionNote ?? '',
      // Last, right before the user's message (see RELATIONSHIP_PERSPECTIVE_REMINDER).
      RELATIONSHIP_PERSPECTIVE_REMINDER,
    ]
      .filter(Boolean)
      .join('\n\n'),
    settings,
  );
}

export function buildCharacterReplySystemInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
  history: ChatMessage[],
  userInput = '',
) {
  const autoMemorySummary = buildLongTermMemorySummary(history);
  const personaRulePolicy = resolvePersonaRulePolicy(personality);

  return buildRealWorldTimeSystemInstruction(
    [
      buildDialogueCompletionPresetInstruction(personality),
      CHARACTER_PERSONA_ENFORCEMENT_INSTRUCTION,
      RELATIONSHIP_PERSPECTIVE_INSTRUCTION,
      buildCharacterPersonaProfileInstruction(personality),
      buildCharacterPersonaLockInstruction(personality),
      buildCharacterKnowledgeProfileInstruction(personality),
      buildCharacterFewShotInstruction(personality),
      buildUserDefinedRoleMemoryInstruction(personality, settings, autoMemorySummary, userInput, history),
      buildWorkTaskInstruction(settings.workTasks),
      describeBackgroundTasksForPrompt(),
      buildWebLearningInstruction(personality, settings),
      personality.recallNote ?? '',
      personality.cognitionNote ?? '',
      CHARACTER_TOOL_PROTOCOL_INSTRUCTION,
      CHARACTER_DIAGRAM_INSTRUCTION,
      personaRulePolicy.mode === 'default' ? CHARACTER_REPLY_FORMAT_INSTRUCTION : '',
      buildFinalPersonaAdherenceInstruction(personality),
      buildPersonaRuleContractInstruction(personality),
      // No per-turn part in this path: the one-line reminder goes last.
      RELATIONSHIP_PERSPECTIVE_REMINDER,
    ]
      .filter(Boolean)
      .join('\n\n'),
    settings,
  );
}
