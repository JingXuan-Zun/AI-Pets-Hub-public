// Who greets when the app opens (12-22, user: "每天的第一次打开她不会主动打招呼"). Since 09-15 the
// greeting only ran while the chat history was empty, so after the first day nobody ever greeted.
import type { ChatMessage } from '../types';
import { resolveChatMessagePetId } from '../components/chat/chatMessageScopeUtils';

/** A new day begins at 5: someone still up at 2 a.m. is having the same evening. */
const DAY_STARTS_AT_HOUR = 5;
/** Opened again within this long after the last words (a restart): nobody greets. */
export const REOPEN_QUIET_MS = 30 * 60_000;
/** On the first opening of the day, at most this many of the others also speak. */
export const MAX_OTHER_GREETERS = 1;
const LAST_DAY_KEY = 'desktop-pet.startup-greeting-day.v1';

export function greetingDay(now: number) {
  const day = new Date(now - DAY_STARTS_AT_HOUR * 60 * 60_000);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}

export function readLastGreetingDay() {
  try { return globalThis.localStorage?.getItem(LAST_DAY_KEY) ?? ''; } catch { return ''; }
}

export function saveGreetingDay(now: number) {
  try { globalThis.localStorage?.setItem(LAST_DAY_KEY, greetingDay(now)); } catch { /* she may greet twice today */ }
}

export interface StartupGreetingPlan {
  /** First opening of the day. */
  firstToday: boolean;
  /** The one the user last talked with: on the first opening of the day she always greets. */
  main: string | null;
  /** Asked too, each by her own wish; only on the first opening of the day. */
  others: string[];
}

export function planStartupGreeting(options: { lastDay: string; messages: ChatMessage[]; now: number; petIds: string[]; selectedPetId: string | null }): StartupGreetingPlan {
  const { lastDay, messages, now, petIds, selectedPetId } = options;
  const firstToday = lastDay !== greetingDay(now);
  const lastTalk = [...messages].reverse().find((message) => message.role === 'user' && petIds.includes(resolveChatMessagePetId(message) ?? ''));
  const talkedWith = lastTalk ? resolveChatMessagePetId(lastTalk) : null;
  const main = talkedWith ?? (selectedPetId && petIds.includes(selectedPetId) ? selectedPetId : petIds[0] ?? null);
  const lastAt = messages.reduce((latest, message) => Math.max(latest, message.createdAt ?? 0), 0);
  if (!firstToday && now - lastAt < REOPEN_QUIET_MS) return { firstToday, main: null, others: [] };
  return { firstToday, main, others: firstToday ? petIds.filter((id) => id !== main) : [] };
}
