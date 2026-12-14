import { useSyncExternalStore } from 'react';
import type { PhoneChannel } from './phoneShare';
import { budgetLeft, dayKey, type LearningDirectionKind, type LearningPage, type LearningShare } from './webLearningRules';
import { clampDailyBudget, DEFAULT_DAILY_BUDGET_YUAN } from './webLearningSettings';
import type { LearnedItem } from './webLearningCheckRules';

// Online-learning records shared by every window (the pet window runs sessions, the chat
// window's home page shows the diary): localStorage, plus the `storage` event so the other
// window updates at once. Small and local; the user deletes entries by hand or through her.

const STORAGE_KEY = 'desktop-pet.web-learning.v1';
const MAX_ENTRIES = 200;
const UNREACHABLE_FOR_MS = 24 * 60 * 60 * 1000;

export interface LearningDiaryEntry {
  costYuan: number;
  /** New field / following up / her own interest (absent on entries from before it existed). */
  direction?: LearningDirectionKind;
  /** Broad field (天文、美食…): later trips avoid her recent ones. */
  field?: string;
  endedAt: number;
  id: string;
  /** Other characters she brought along. */
  invited?: string[];
  /** Also sent to the phone (the user was away). */
  sentTo?: PhoneChannel;
  /** Memories she took from this session (remembered at once unless found contested and not confirmed). */
  memoriesProposed: number;
  /** What she learned and what became of each (12-08): for the daily report. */
  learned?: LearnedItem[];
  pages: LearningPage[];
  petId: string;
  petName: string;
  shares: LearningShare[];
  site: string;
  startedAt: number;
  status: 'done' | 'stopped' | 'failed';
  /** Her own words about what she saw and learned (or why it stopped). */
  summary: string;
  topic: string;
}

interface LearningState {
  /** The daily limit for all characters (the user's setting, mirrored here so every window sees it). */
  budgetYuan?: number;
  entries: LearningDiaryEntry[];
  lastDeclinedAt: number;
  lastOfferAt: number;
  /** When she last gave the daily report of what she learned (webLearningCheckRules.ts). */
  lastReportAt?: number;
  /** When she asked lately (two days kept), for "at most N a day". */
  offerTimes?: number[];
  /** Spent per day (all characters together), last few days kept. */
  spent: Record<string, number>;
  /** Sites whose pages did not load here (“B站”), until when they are avoided. */
  unreachable?: Record<string, number>;
}

const EMPTY: LearningState = { entries: [], lastDeclinedAt: 0, lastOfferAt: 0, spent: {} };
const listeners = new Set<() => void>();
let cache: LearningState | null = null;

function storage() {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

function read(): LearningState {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? 'null') as Partial<LearningState> | null;
    cache = {
      ...(parsed?.budgetYuan !== undefined ? { budgetYuan: clampDailyBudget(parsed.budgetYuan) } : {}),
      entries: Array.isArray(parsed?.entries) ? parsed!.entries : [],
      lastDeclinedAt: Number(parsed?.lastDeclinedAt) || 0,
      lastOfferAt: Number(parsed?.lastOfferAt) || 0,
      lastReportAt: Number(parsed?.lastReportAt) || 0,
      offerTimes: Array.isArray(parsed?.offerTimes) ? parsed!.offerTimes.map(Number).filter(Number.isFinite) : [],
      spent: parsed?.spent && typeof parsed.spent === 'object' ? parsed.spent : {},
      unreachable: parsed?.unreachable && typeof parsed.unreachable === 'object' ? parsed.unreachable : {},
    };
  } catch {
    cache = { ...EMPTY };
  }
  return cache;
}

function write(next: LearningState) {
  const days = Object.keys(next.spent).sort().slice(-14);
  cache = { ...next, entries: next.entries.slice(-MAX_ENTRIES), spent: Object.fromEntries(days.map((day) => [day, next.spent[day]])) };
  try { storage()?.setItem(STORAGE_KEY, JSON.stringify(cache)); } catch { /* full or blocked: kept in memory */ }
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    cache = null;
    listeners.forEach((listener) => listener());
  });
}

export const webLearningStore = {
  get: read,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  spentOn(time = Date.now()) {
    return read().spent[dayKey(time)] ?? 0;
  },
  /** Today's limit for all characters together (the user's setting; default ¥3). */
  budget() {
    return read().budgetYuan ?? DEFAULT_DAILY_BUDGET_YUAN;
  },
  /** Mirrors the user's setting (pet window from the saved config, settings window on save). */
  setBudget(yuan: number) {
    const next = clampDailyBudget(yuan);
    if (read().budgetYuan === next) return;
    write({ ...read(), budgetYuan: next });
  },
  leftToday(time = Date.now()) {
    return budgetLeft(webLearningStore.spentOn(time), webLearningStore.budget());
  },
  /** Every model call of a session adds here at once, so the daily limit holds across characters and windows. */
  addSpend(yuan: number, time = Date.now()) {
    if (!(yuan > 0)) return;
    const state = read();
    const day = dayKey(time);
    write({ ...state, spent: { ...state.spent, [day]: (state.spent[day] ?? 0) + yuan } });
  },
  markOffered(time = Date.now()) {
    const keepFrom = time - 2 * 24 * 60 * 60 * 1000;
    write({ ...read(), lastOfferAt: time, offerTimes: [...(read().offerTimes ?? []).filter((at) => at >= keepFrom), time] });
  },
  /** How many times she asked to go since local midnight. */
  offersOn(time = Date.now()) {
    const day = new Date(time);
    day.setHours(0, 0, 0, 0);
    return (read().offerTimes ?? []).filter((at) => at >= day.getTime()).length;
  },
  /** A site that did not load: avoided for a day (the network or a block, not her choice). */
  markUnreachable(site: string, time = Date.now()) {
    if (!site.trim()) return;
    write({ ...read(), unreachable: { ...read().unreachable, [site.trim()]: time + UNREACHABLE_FOR_MS } });
  },
  unreachableSites(time = Date.now()) {
    return Object.entries(read().unreachable ?? {}).filter(([, until]) => until > time).map(([site]) => site);
  },
  markReported(time = Date.now()) { write({ ...read(), lastReportAt: time }); },
  markDeclined(time = Date.now()) { write({ ...read(), lastDeclinedAt: time }); },
  addEntry(entry: LearningDiaryEntry) { write({ ...read(), entries: [...read().entries, entry] }); },
  /** Only after the user confirmed (card or the diary's second click). */
  removeEntry(id: string) {
    const state = read();
    if (!state.entries.some((entry) => entry.id === id)) return false;
    write({ ...state, entries: state.entries.filter((entry) => entry.id !== id) });
    return true;
  },
  /** Tests only. */
  reset() { write({ ...EMPTY }); },
};

export function useWebLearningState() {
  return useSyncExternalStore(webLearningStore.subscribe, read, read);
}
