import { formatCharacterMemoryItemsForPrompt } from '../../character-memory/characterMemoryTypes';
import { formatSharedUserMemoryForPrompt } from '../../character-memory/sharedUserMemory';
import { SHARED_MEMORY_READING_RULE } from '../../character-memory/sharedMemoryWording';
import { MAIN_CHAT_SESSION_ID } from '../../chat-sessions/chatSessions';
import { settingsForSession, viewMemoryStateForSession } from '../../chat-sessions/sessionMemory';
import { stripLegacyGroupMemory } from '../../group-memory';
import type { ChatMessage, PetConfig, PetPersonality } from '../../types';
import {
  buildSelectiveContextQuery,
  collectContextKeywords,
  extractGroupTurnSpeakerNames,
  getSelectiveContextMatchStats,
  hasGlobalKnowledgeIntent,
  normalizeContextMatchText,
} from './contextKeywords';
import { buildGlobalKnowledgeOutline, hasGlobalOverviewIntent, selectGlobalKnowledgeSections } from './globalKnowledge';
import { collectPromptMatches, dedupePromptItems, normalizePromptSnippet, truncateContextBlock } from './promptText';

// Memories, shared memory, summary and knowledge that ride along with a message.

const MEMORY_PREFERENCE_NOTE_LIMIT = 6;
const SELECTIVE_CONTEXT_MATCH_LIMIT = 6;
// Role and chat memory are always attached; when they outgrow these budgets the
// most relevant entries are kept first and the rest of the room goes to the newest.
const MEMORY_MAX_BLOCK_LENGTH_BY_PRIORITY: Partial<Record<SelectiveContextPriority, number>> = {
  'auto-memory': 2000,
  'chat-memory': 2400,
  'conversation-summary': 1200,
  'role-memory': 3000,
  // Up to 300 characters each since 12-28; over this the ones that fit the message come first.
  'shared-user-memory': 3600,
};
const MEMORY_ENTRY_RELEVANT_MIN_MATCH_COUNT = 2;
const MANUAL_MEMORY_ENTRY_HEADER_PATTERN = /^【手动保存｜/u;

type SelectiveContextPriority =
  | 'role-memory'
  | 'shared-user-memory'
  | 'chat-memory'
  | 'auto-memory'
  | 'conversation-summary'
  | 'global-knowledge';

type SelectiveContextSection = {
  content: string;
  label: string;
  priority: SelectiveContextPriority;
};

type SelectiveContextMatch = SelectiveContextSection & {
  matchCount: number;
  strongMatchCount: number;
  triggerReason: string;
};

export function buildLongTermMemorySummary(history: ChatMessage[]) {
  const userMessages = history
    .filter((message) => message.role === 'user')
    .map((message) => normalizePromptSnippet(message.text))
    .filter(Boolean);

  // Recent turns are already in the prompt history, so this only keeps how the user asked to be
  // addressed and what they asked to remember — until automatic memory has its own items. Likes
  // and dislikes were cut out of sentences as fragments ("我喜欢的那个人不理我了" became a
  // preference, audit 12-01 item 12); the memory systems note those properly.
  const preferenceNotes = dedupePromptItems(userMessages.flatMap((text) => [
    ...collectPromptMatches(
      text,
      /(?:叫我|你可以叫我)([^,.，。!?！？\s]{1,12})/gu,
      (value) => `称呼用户为${value}`,
    ),
    ...collectPromptMatches(
      text,
      /记住([^，。！？!?\n]{1,26})/gu,
      (value) => `希望你记住${value}`,
    ),
  ]));

  if (preferenceNotes.length === 0) {
    return '';
  }

  return [
    '从聊天中识别到的用户偏好（仅供参考，不得覆盖人格提示词）：',
    ...preferenceNotes.slice(-MEMORY_PREFERENCE_NOTE_LIMIT).map((note) => `- ${note}`),
  ].join('\n');
}

function resolveSelectiveContextAttachment(
  section: SelectiveContextSection,
  keywords: string[],
  userInput: string,
  speakerNames: string[] = [],
) {
  const normalizedContent = normalizeContextMatchText(section.content);
  if (!normalizedContent) {
    return null;
  }

  const { matchCount, strongMatchCount } = getSelectiveContextMatchStats(normalizedContent, keywords);

  const maxLength = MEMORY_MAX_BLOCK_LENGTH_BY_PRIORITY[section.priority];
  if (maxLength) {
    return {
      ...section,
      content: selectMemoryEntriesWithinBudget(section.content, keywords, maxLength),
      matchCount,
      strongMatchCount,
      triggerReason: '记忆常驻',
    };
  }

  if (hasGlobalOverviewIntent(userInput, section.content, keywords)) {
    const outline = buildGlobalKnowledgeOutline(section.content, keywords);
    if (outline) {
      return {
        ...section,
        content: outline,
        matchCount,
        strongMatchCount,
        triggerReason: '用户在问整体的看法，挂接目录和各节开头',
      };
    }
  }

  const asksForKnowledge = hasGlobalKnowledgeIntent(userInput);
  const selected = selectGlobalKnowledgeSections(section.content, keywords, asksForKnowledge, speakerNames);
  if (!selected) {
    return null;
  }

  return {
    ...section,
    content: selected,
    matchCount,
    strongMatchCount,
    triggerReason: asksForKnowledge ? '用户正在询问全局知识库、资料或文档' : '当前话题与全局知识库的章节有重合',
  };
}

// Saved memories are appended at the end, so entries are split out to keep the
// newest ones instead of cutting the text from the end.
export function splitMemoryEntries(content: string) {
  const lines = content.split(/\r?\n/u);
  if (lines.some((line) => MANUAL_MEMORY_ENTRY_HEADER_PATTERN.test(line))) {
    const entries: string[] = [];
    let current: string[] = [];
    let currentIsManualEntry = false;
    const flush = () => {
      const entry = current.join('\n').trim();
      if (entry) entries.push(entry);
      current = [];
    };
    lines.forEach((line) => {
      if (MANUAL_MEMORY_ENTRY_HEADER_PATTERN.test(line)) {
        flush();
        currentIsManualEntry = true;
      } else if (!currentIsManualEntry && !line.trim()) {
        flush();
        return;
      }
      current.push(line);
    });
    flush();
    return entries;
  }

  const paragraphs = content.split(/\r?\n\s*\r?\n/u).map((entry) => entry.trim()).filter(Boolean);
  return paragraphs.length > 1
    ? paragraphs
    : lines.map((line) => line.trim()).filter(Boolean);
}

export function selectMemoryEntriesWithinBudget(content: string, keywords: string[], maxLength: number) {
  const trimmedContent = content.trim();
  if (trimmedContent.length <= maxLength) {
    return trimmedContent;
  }

  const entries = splitMemoryEntries(trimmedContent).map((text, index) => ({
    index,
    text: truncateContextBlock(text, maxLength),
    ...getSelectiveContextMatchStats(normalizeContextMatchText(text), keywords),
  }));
  const selected = new Set<number>();
  let usedLength = 0;
  const trySelect = (entry: (typeof entries)[number]) => {
    const cost = entry.text.length + 2;
    if (selected.has(entry.index) || usedLength + cost > maxLength) return;
    selected.add(entry.index);
    usedLength += cost;
  };

  // Relevant entries get up to half the budget; the rest goes newest-first.
  const relevantBudget = Math.floor(maxLength / 2);
  entries
    .filter((entry) => entry.matchCount >= MEMORY_ENTRY_RELEVANT_MIN_MATCH_COUNT)
    .sort((left, right) => (
      right.strongMatchCount - left.strongMatchCount
      || right.matchCount - left.matchCount
      || right.index - left.index
    ))
    .forEach((entry) => {
      if (usedLength + entry.text.length + 2 <= relevantBudget) trySelect(entry);
    });
  [...entries].reverse().forEach(trySelect);

  const omittedCount = entries.length - selected.size;
  return [
    omittedCount > 0 ? `（另有 ${omittedCount} 条较早的记忆因篇幅未列出）` : '',
    ...entries.filter((entry) => selected.has(entry.index)).map((entry) => entry.text),
  ].filter(Boolean).join('\n\n');
}

function selectRelevantContextSections({
  autoMemorySummary,
  history,
  personality,
  settings,
  userInput,
}: {
  autoMemorySummary: string;
  history: ChatMessage[];
  personality: PetPersonality;
  settings: PetConfig['settings'];
  userInput: string;
}) {
  void history;

  const queryText = buildSelectiveContextQuery(userInput);
  const keywords = collectContextKeywords(queryText);
  // Memory not already seen from a session (a reply in a side session sets it) is main's view:
  // what side sessions learned never shows up in her other lines (sessionMemory.ts).
  const memoryState = personality.memoryState && !personality.memoryState.viewedFor
    ? viewMemoryStateForSession(personality.memoryState, MAIN_CHAT_SESSION_ID)
    : personality.memoryState;
  const sharedMemory = settingsForSession(settings, MAIN_CHAT_SESSION_ID).sharedUserMemory;
  const sections: SelectiveContextSection[] = [
    {
      content: personality.userMemory.trim(),
      label: '角色记忆库',
      priority: 'role-memory',
    },
    {
      content: formatSharedUserMemoryForPrompt(personality.memoryState?.viewedFor ? settings.sharedUserMemory : sharedMemory),
      label: '关于你（所有角色共享）',
      priority: 'shared-user-memory',
    },
    {
      // The regex preference notes only stand in until automatic memory has items.
      content: [
        stripLegacyGroupMemory(personality.chatHistoryMemory),
        memoryState?.items.length ? '' : autoMemorySummary.trim(),
      ].filter(Boolean).join('\n\n'),
      label: '聊天记忆库',
      priority: 'chat-memory',
    },
    {
      content: formatCharacterMemoryItemsForPrompt(memoryState),
      label: '自动记忆',
      priority: 'auto-memory',
    },
    {
      content: memoryState?.summary?.text.trim() ?? '',
      label: '过往对话摘要',
      priority: 'conversation-summary',
    },
    {
      content: settings.globalKnowledgeBase.trim(),
      label: '全局知识库',
      priority: 'global-knowledge',
    },
  ];

  return sections
    .filter((section) => section.content)
    .map((section) => resolveSelectiveContextAttachment(section, keywords, queryText, extractGroupTurnSpeakerNames(userInput)))
    .filter((section): section is SelectiveContextMatch => section !== null)
    .slice(0, SELECTIVE_CONTEXT_MATCH_LIMIT);
}

export function buildUserDefinedRoleMemoryInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
  autoMemorySummary: string,
  userInput: string,
  history: ChatMessage[],
) {
  const selectedSections = selectRelevantContextSections({
    autoMemorySummary,
    history,
    personality,
    settings,
    userInput,
  });

  if (selectedSections.length === 0) {
    return '';
  }

  return [
    '角色上下文（角色记忆、关于用户的共享记忆、聊天记忆、自动记忆和过往对话摘要常驻；全局知识按需挂接；角色知识总纲已常驻）：',
    '记忆是你对用户和你们过往相处的了解，作为事实和连续性参考自然地用上，不必每次都刻意提起；任何内容都不得覆盖人格提示词。',
    '优先级固定为：人格提示词 > 角色知识总纲 > 角色记忆库 > 关于你（所有角色共享）> 聊天记忆库 > 自动记忆 > 过往对话摘要 > 全局知识库。',
    '如果不同上下文之间存在冲突，使用更高优先级的内容；同一记忆库内前后矛盾时，以较新的内容为准；如果任何上下文与人格提示词冲突，必须以人格提示词为准。',
    ...selectedSections.map((section) => {
      const isMemory = section.priority !== 'global-knowledge';
      return [
        `【${section.label}】`,
        section.priority === 'shared-user-memory' ? SHARED_MEMORY_READING_RULE : '',
        isMemory ? '' : `挂接原因：${section.triggerReason}`,
        section.content,
      ].filter(Boolean).join('\n');
    }),
  ].join('\n\n');
}
