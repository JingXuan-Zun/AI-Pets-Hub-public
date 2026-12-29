import { formatMemoryLineForPrompt } from './memoryTime';
export type CharacterMemoryKind = 'event' | 'other' | 'preference' | 'profile' | 'promise';

export const CHARACTER_MEMORY_KINDS: CharacterMemoryKind[] = ['profile', 'preference', 'promise', 'event', 'other'];

export const CHARACTER_MEMORY_KIND_LABELS: Record<CharacterMemoryKind, string> = {
  event: '经历',
  other: '其他',
  preference: '喜好',
  profile: '个人信息',
  promise: '约定',
};

export type CharacterMemoryItem = {
  createdAt: number;
  id: string;
  kind: CharacterMemoryKind;
  /** Pinned items are always kept when the memory outgrows its prompt budget. */
  pinned?: boolean;
  /** The private-chat session it was learned in (chat-sessions/sessionMemory.ts); none = main. */
  sessionId?: string;
  source: 'auto' | 'manual';
  text: string;
  updatedAt: number;
};

export type CharacterConversationSummary = {
  /** createdAt of the newest private-chat message folded into the summary. */
  coveredUntil: number;
  text: string;
  updatedAt: number;
};

/** One 做梦 run (memoryDreaming.ts): what she changed while reading back her chat. */
export type MemoryDreamReport = {
  at: number;
  /** The chat it read: createdAt of its oldest and newest message, and how many. */
  from: number;
  until: number;
  messages: number;
  added: string[];
  fixed: Array<{ before: string; after: string }>;
  merged: Array<{ from: string[]; into: string }>;
  unsure: string[];
  /**
   * 知识记忆人格 (neural-memory/neuralMemoryDreaming.ts): what she found went in as memory proposals —
   * 'auto' remembered at once (自动记住), 'ask' waiting on the proposal list for the user.
   */
  via?: 'auto' | 'ask';
  /** 知识记忆人格: topic pages (neural-memory/topicPages.ts) written or rewritten after this run. */
  pages?: string[];
};

export type MemoryDreamState = {
  /** When the last run finished (0 = never). */
  lastAt: number;
  /** createdAt of the newest message already read back. */
  coveredUntil: number;
  /** Set by the memory page's 现在整理一次: runs at the next check, idle or not. */
  requestedAt?: number;
  /** Newest first. */
  reports: MemoryDreamReport[];
};

export type CharacterManualMemoryField = 'chatHistoryMemory' | 'userMemory';

export type CharacterMemoryState = {
  items: CharacterMemoryItem[];
  /** Items as they were before the last automatic removal or tidy-up. */
  itemsBackup: { items: CharacterMemoryItem[]; savedAt: number } | null;
  /** A hand-written memory field as it was before the last tidy-up. */
  manualBackup: { field: CharacterManualMemoryField; savedAt: number; text: string } | null;
  summary: CharacterConversationSummary | null;
  /** Each side session's own summary (the main one is `summary`). */
  sessionSummaries?: Record<string, CharacterConversationSummary>;
  /** 做梦: the daily read-back of the chat (memoryDreaming.ts). */
  dream?: MemoryDreamState;
  /** Set on a session's view of the memory (not saved): the prompt uses it as it is. */
  viewedFor?: string;
};

export const CHARACTER_MEMORY_ITEM_MAX_LENGTH = 200;
/** 12-28 (user): 60 loses the details, but not endless either. Every step a shared memory goes through keeps this much. */
export const SHARED_MEMORY_MAX_LENGTH = 300;
export const CHARACTER_MEMORY_MAX_ITEMS = 120;
export const CHARACTER_CONVERSATION_SUMMARY_MAX_LENGTH = 1200;

export const EMPTY_CHARACTER_MEMORY_STATE: CharacterMemoryState = {
  items: [],
  itemsBackup: null,
  manualBackup: null,
  summary: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function isCharacterMemoryKind(value: unknown): value is CharacterMemoryKind {
  return typeof value === 'string' && (CHARACTER_MEMORY_KINDS as string[]).includes(value);
}

export function compactMemoryText(value: string, maxLength = CHARACTER_MEMORY_ITEM_MAX_LENGTH) {
  const normalized = value.replace(/\s+/gu, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized;
}

export function memoryTextFingerprint(value: string) {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function normalizeCharacterMemoryItems(value: unknown, maxLength = CHARACTER_MEMORY_ITEM_MAX_LENGTH): CharacterMemoryItem[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  return value.flatMap((entry): CharacterMemoryItem[] => {
    if (!isRecord(entry) || typeof entry.text !== 'string' || typeof entry.id !== 'string') return [];
    const text = compactMemoryText(entry.text, maxLength);
    if (!text || !entry.id || seenIds.has(entry.id)) return [];
    seenIds.add(entry.id);
    const createdAt = finiteNumber(entry.createdAt, 0);
    return [{
      createdAt,
      id: entry.id,
      kind: isCharacterMemoryKind(entry.kind) ? entry.kind : 'other',
      ...(entry.pinned === true ? { pinned: true } : {}),
      ...(typeof entry.sessionId === 'string' && entry.sessionId ? { sessionId: entry.sessionId } : {}),
      source: entry.source === 'manual' ? 'manual' : 'auto',
      text,
      updatedAt: finiteNumber(entry.updatedAt, createdAt),
    }];
  }).slice(-CHARACTER_MEMORY_MAX_ITEMS);
}

export function normalizeCharacterMemoryState(value: unknown): CharacterMemoryState {
  if (!isRecord(value)) return EMPTY_CHARACTER_MEMORY_STATE;
  const summary = isRecord(value.summary) && typeof value.summary.text === 'string' && value.summary.text.trim()
    ? {
      coveredUntil: finiteNumber(value.summary.coveredUntil, 0),
      text: value.summary.text.trim().slice(0, CHARACTER_CONVERSATION_SUMMARY_MAX_LENGTH),
      updatedAt: finiteNumber(value.summary.updatedAt, 0),
    }
    : null;
  const itemsBackup = isRecord(value.itemsBackup)
    ? { items: normalizeCharacterMemoryItems(value.itemsBackup.items), savedAt: finiteNumber(value.itemsBackup.savedAt, 0) }
    : null;
  const manualBackup = isRecord(value.manualBackup)
    && (value.manualBackup.field === 'userMemory' || value.manualBackup.field === 'chatHistoryMemory')
    && typeof value.manualBackup.text === 'string'
    ? {
      field: value.manualBackup.field as CharacterManualMemoryField,
      savedAt: finiteNumber(value.manualBackup.savedAt, 0),
      text: value.manualBackup.text,
    }
    : null;
  const sessionSummaries = isRecord(value.sessionSummaries)
    ? Object.fromEntries(Object.entries(value.sessionSummaries).flatMap(([id, entry]) => (
      isRecord(entry) && typeof entry.text === 'string' && entry.text.trim()
        ? [[id, { coveredUntil: finiteNumber(entry.coveredUntil, 0), text: entry.text.trim().slice(0, CHARACTER_CONVERSATION_SUMMARY_MAX_LENGTH), updatedAt: finiteNumber(entry.updatedAt, 0) }]]
        : []
    )))
    : undefined;
  const dream = normalizeMemoryDreamState(value.dream);
  return {
    items: normalizeCharacterMemoryItems(value.items), itemsBackup, manualBackup, summary,
    ...(sessionSummaries && Object.keys(sessionSummaries).length ? { sessionSummaries } : {}),
    ...(dream ? { dream } : {}),
  };
}

function stringList(value: unknown, limit: number) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, limit) : [];
}

function normalizeMemoryDreamReport(value: unknown): MemoryDreamReport | null {
  if (!isRecord(value)) return null;
  return {
    added: stringList(value.added, 20),
    at: finiteNumber(value.at, 0),
    fixed: (Array.isArray(value.fixed) ? value.fixed : []).flatMap((entry) => (
      isRecord(entry) && typeof entry.before === 'string' && typeof entry.after === 'string' ? [{ after: entry.after, before: entry.before }] : []
    )).slice(0, 20),
    from: finiteNumber(value.from, 0),
    merged: (Array.isArray(value.merged) ? value.merged : []).flatMap((entry) => (
      isRecord(entry) && typeof entry.into === 'string' ? [{ from: stringList(entry.from, 10), into: entry.into }] : []
    )).slice(0, 20),
    messages: finiteNumber(value.messages, 0),
    unsure: stringList(value.unsure, 20),
    until: finiteNumber(value.until, 0),
    ...(value.via === 'auto' || value.via === 'ask' ? { via: value.via } : {}),
    ...(Array.isArray(value.pages) ? { pages: value.pages.filter((item): item is string => typeof item === 'string').slice(0, 10) } : {}),
  };
}

export function normalizeMemoryDreamState(value: unknown): MemoryDreamState | null {
  if (!isRecord(value)) return null;
  const requestedAt = finiteNumber(value.requestedAt, 0);
  return {
    coveredUntil: finiteNumber(value.coveredUntil, 0),
    lastAt: finiteNumber(value.lastAt, 0),
    reports: (Array.isArray(value.reports) ? value.reports : []).map(normalizeMemoryDreamReport).filter((entry): entry is MemoryDreamReport => Boolean(entry)).slice(0, 5),
    ...(requestedAt ? { requestedAt } : {}),
  };
}

let memoryItemSequence = 0;
export function createCharacterMemoryItemId(now = Date.now()) {
  memoryItemSequence += 1;
  return `memory-${now.toString(36)}-${memoryItemSequence.toString(36)}`;
}

/**
 * Prompt text for the automatic memory list. Pinned items go last so the
 * newest-first budget fill always keeps them.
 */
export function formatCharacterMemoryItemsForPrompt(state: CharacterMemoryState | undefined) {
  const items = state?.items ?? [];
  const ordered = [
    ...items.filter((item) => !item.pinned).sort((left, right) => left.updatedAt - right.updatedAt),
    ...items.filter((item) => item.pinned),
  ];
  return ordered.map(formatMemoryLineForPrompt).join('\n');
}
