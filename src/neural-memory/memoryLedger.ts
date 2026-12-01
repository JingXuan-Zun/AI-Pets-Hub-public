import { useSyncExternalStore } from 'react';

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
  /** Last time it came up in recall at all (directly or by association). */
  lastRecalledAt?: number;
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
  return { ...ledger, [nodeId]: { ...current, events: [...current.events, event].slice(-MAX_EVENTS) } };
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
  return Math.max(0, ...(history?.events.filter((event) => event.kind === 'checked').map((event) => event.at) ?? []));
}

/** When what the memory says now was last set: its last correction, else when it was noted. */
export function memoryNotedAt(history: MemoryHistory | undefined, createdAt: number) {
  const corrected = history?.events.filter((event) => event.kind === 'corrected').map((event) => event.at) ?? [];
  return corrected.length ? Math.max(...corrected) : createdAt;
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
