import { useSyncExternalStore } from 'react';
import type { MemorySource } from './memorySource';

// A memory's history (2026-12-01, the memory lifecycle, learned from Lingshu's evidence ledger):
// when the user approved it, when a change rewrote it (and what it said before), and how often the
// user brings it up. Approval and correction are the user's own word (evidence); mentions only say
// it matters to them (relevance, not truth). Kept beside the graph per character, like the living
// brain's state; memories themselves are untouched.

export type MemoryEvent =
  | { kind: 'approved'; at: number }
  | { kind: 'corrected'; at: number; from: string }
  /** She was given the wish to ask how a past plan went (asked once per plan). */
  | { kind: 'follow-up'; at: number }
  /** The user looked at it in 记忆体检 and said it is still right (memoryCheckup.ts). */
  | { kind: 'checked'; at: number };

export interface MemoryHistory {
  events: MemoryEvent[];
  mentions: number;
  lastMentionAt?: number;
  /**
   * When each kind of event last happened (and the first approval), kept outside the 20-event log
   * (12-12 outside review: after 20 more events a correction fell out of the log and the memory
   * read as old as when it was first noted; a plan's follow-up could be asked again).
   */
  lastEventAt?: Partial<Record<MemoryEvent['kind'], number>>;
  firstApprovedAt?: number;
  /** Last time it came up in recall at all (directly or by association). */
  lastRecalledAt?: number;
  /** Where its current wording came from (memorySource.ts, 12-08); absent on older memories. */
  source?: MemorySource;
  /** The character who said it (source 'character'). */
  sourceName?: string;
  /** Who let it in: remembered automatically, or the user clicked / said 记住 on it. */
  sourceBy?: 'auto' | 'user';
  /** The private-chat session it was learned in (chat-sessions/sessionMemory.ts); none = main. */
  session?: string;
}

export type MemoryLedger = Record<string, MemoryHistory>;

const MAX_EVENTS = 20;
const keyOf = (roleId: string) => `desktop-pet.memory-ledger.v1:${roleId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: MemoryLedger }>();
const EMPTY: MemoryLedger = {};

export function readMemoryLedger(roleId: string): MemoryLedger {
  try {
    const raw = window.localStorage.getItem(keyOf(roleId));
    const cached = cache.get(roleId);
    if (cached && cached.raw === raw) return cached.value;
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    const value = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as MemoryLedger : {};
    cache.set(roleId, { raw, value });
    return value;
  } catch {
    return EMPTY;
  }
}

function write(roleId: string, ledger: MemoryLedger) {
  try {
    const raw = JSON.stringify(ledger);
    window.localStorage.setItem(keyOf(roleId), raw);
    cache.set(roleId, { raw, value: ledger });
  } catch {
    // Not kept: the memory itself is fine, only its history is missing.
  }
  listeners.forEach((listener) => listener());
}

/** Pure: the ledger with one more event for a memory. */
export function withMemoryEvent(ledger: MemoryLedger, nodeId: string, event: MemoryEvent): MemoryLedger {
  const current = ledger[nodeId] ?? { events: [], mentions: 0 };
  return {
    ...ledger,
    [nodeId]: {
      ...current,
      events: [...current.events, event].slice(-MAX_EVENTS),
      lastEventAt: { ...current.lastEventAt, [event.kind]: Math.max(event.at, current.lastEventAt?.[event.kind] ?? 0) },
      ...(event.kind === 'approved' && !current.firstApprovedAt ? { firstApprovedAt: event.at } : {}),
    },
  };
}

/** When this kind of event last happened (0: never), from the kept time or the log. */
export function lastMemoryEventAt(history: MemoryHistory | undefined, kind: MemoryEvent['kind']) {
  return Math.max(0, history?.lastEventAt?.[kind] ?? 0, ...(history?.events.filter((event) => event.kind === kind).map((event) => event.at) ?? []));
}

/** When it was first approved (null: unknown), from the kept time or the log. */
export function memoryApprovedAt(history: MemoryHistory | undefined) {
  return history?.firstApprovedAt ?? history?.events.find((event) => event.kind === 'approved')?.at ?? null;
}

/** Pure: the user brought these memories up again. */
export function withMemoryMentions(ledger: MemoryLedger, nodeIds: string[], at: number): MemoryLedger {
  if (!nodeIds.length) return ledger;
  const next = { ...ledger };
  for (const nodeId of new Set(nodeIds)) {
    const current = next[nodeId] ?? { events: [], mentions: 0 };
    next[nodeId] = { ...current, lastMentionAt: at, mentions: current.mentions + 1 };
  }
  return next;
}

/** Pure: where this memory's wording came from and who let it in. */
export function withMemorySource(ledger: MemoryLedger, nodeId: string, source: { by: 'auto' | 'user'; name?: string; source: MemorySource }): MemoryLedger {
  const current = ledger[nodeId] ?? { events: [], mentions: 0 };
  const { sourceName: _drop, ...rest } = current;
  return { ...ledger, [nodeId]: { ...rest, source: source.source, sourceBy: source.by, ...(source.name ? { sourceName: source.name } : {}) } };
}

export function recordMemorySource(roleId: string, nodeId: string, source: { by: 'auto' | 'user'; name?: string; source: MemorySource }) {
  write(roleId, withMemorySource(readMemoryLedger(roleId), nodeId, source));
}

/** Notes that a memory was learned in a side session (main sessions are not written). */
export function recordMemorySession(roleId: string, nodeId: string, session: string | null | undefined) {
  if (!session || session === 'main') return;
  const ledger = readMemoryLedger(roleId);
  const current = ledger[nodeId] ?? { events: [], mentions: 0 };
  if (current.session === session) return;
  write(roleId, { ...ledger, [nodeId]: { ...current, session } });
}

export function recordMemoryEvent(roleId: string, nodeId: string, event: MemoryEvent) {
  write(roleId, withMemoryEvent(readMemoryLedger(roleId), nodeId, event));
}

export function recordMemoryMentions(roleId: string, nodeIds: string[], at: number) {
  if (nodeIds.length) write(roleId, withMemoryMentions(readMemoryLedger(roleId), nodeIds, at));
}

/** Pure: these memories came up in recall (keeps them from fading). */
export function withMemoryRecalls(ledger: MemoryLedger, nodeIds: string[], at: number): MemoryLedger {
  if (!nodeIds.length) return ledger;
  const next = { ...ledger };
  for (const nodeId of new Set(nodeIds)) next[nodeId] = { ...(next[nodeId] ?? { events: [], mentions: 0 }), lastRecalledAt: at };
  return next;
}

/** One recall: all that came up are fresh again, the ones the user brought up directly are counted. */
export function recordMemoryRecall(roleId: string, recalledIds: string[], mentionedIds: string[], at: number) {
  if (!recalledIds.length && !mentionedIds.length) return;
  write(roleId, withMemoryMentions(withMemoryRecalls(readMemoryLedger(roleId), recalledIds, at), mentionedIds, at));
}

/** Last time anything showed this memory still matters (noted, corrected, mentioned, recalled). */
export function memoryLastLiveAt(history: MemoryHistory | undefined, createdAt: number) {
  return Math.max(memoryNotedAt(history, createdAt), history?.lastMentionAt ?? 0, history?.lastRecalledAt ?? 0, memoryCheckedAt(history));
}

/** When the user last said it is still right (0 = never). */
export function memoryCheckedAt(history: MemoryHistory | undefined) {
  return lastMemoryEventAt(history, 'checked');
}

/** When what the memory says now was last set: its last correction, else when it was noted. */
export function memoryNotedAt(history: MemoryHistory | undefined, createdAt: number) {
  return lastMemoryEventAt(history, 'corrected') || createdAt;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key?.startsWith('desktop-pet.memory-ledger.v1:')) listener(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

export function useMemoryLedger(roleId: string) {
  return useSyncExternalStore(subscribe, () => readMemoryLedger(roleId), () => EMPTY);
}
