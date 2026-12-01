import { effectiveCharge } from '../character-cognition/characterCognitionRules';
import { MAX_CONCERNS, type CharacterCognition, type CognitionConcern } from '../character-cognition/characterCognitionTypes';
import { memoryNotedAt, type MemoryLedger } from './memoryLedger';
import { formatPlanDay, memoryPlanDay } from './memoryTime';

// Memory lifecycle step 3 (2026-12-01): a plan whose day has just passed ("他明天要去开会")
// becomes something on her mind, so she asks how it went — like a friend who remembers.
// Only plans that passed within the last few days (older ones would feel odd to ask about), one
// at a time, and each plan only once (a 'follow-up' event in the memory's history).

export const FOLLOW_UP_CONCERN_PREFIX = 'followup:';
/** Above the speak-first threshold (50): she brings it up herself when her usual rules allow. */
const FOLLOW_UP_CHARGE = 60;
/** Ask only about plans whose day was at most this many days ago. */
const FOLLOW_UP_WITHIN_DAYS = 3;
const DAY_MS = 86_400_000;

export interface FollowUpNote {
  nodeId: string;
  text: string;
  createdAt: number;
}

const isFollowUpConcern = (concern: CognitionConcern) => concern.id.startsWith(FOLLOW_UP_CONCERN_PREFIX);

function startOfDay(ms: number) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** The plan she should ask about now (most recent first), or null. */
export function pickFollowUp(notes: FollowUpNote[], ledger: MemoryLedger, now: number): (FollowUpNote & { planDay: number }) | null {
  const today = startOfDay(now);
  const due = notes
    .filter((note) => !ledger[note.nodeId]?.events.some((event) => event.kind === 'follow-up'))
    .map((note) => ({ ...note, planDay: memoryPlanDay(note.text, memoryNotedAt(ledger[note.nodeId], note.createdAt)) }))
    .filter((note): note is FollowUpNote & { planDay: number } => note.planDay !== null && today > note.planDay && today - note.planDay <= FOLLOW_UP_WITHIN_DAYS * DAY_MS)
    .sort((left, right) => right.planDay - left.planDay);
  return due[0] ?? null;
}

/** Words from the memory that remind her of it (short Chinese pieces, no day words). */
function followUpKeywords(text: string) {
  const words = new Set<string>(['后来', '怎么样', '结果']);
  for (const run of text.replace(/大后天|后天|明天|明早|明晚|今天|今晚|下?周[一二三四五六日天]|周末|\d+[号日月]/gu, ' ').match(/[一-龥]{2,}/gu) ?? []) {
    for (let index = 0; index + 2 <= run.length && words.size < 9; index += 2) words.add(run.slice(index, index + 2));
  }
  return [...words];
}

/** Her state with the past plan on her mind; unchanged if a follow-up already is (one at a time). */
export function withFollowUpConcern(cognition: CharacterCognition, note: FollowUpNote & { planDay: number }, now: number): CharacterCognition {
  if (cognition.concerns.some(isFollowUpConcern)) return cognition;
  const concern: CognitionConcern = {
    about: 'user',
    charge: FOLLOW_UP_CHARGE,
    chargedAt: now,
    createdAt: now,
    id: `${FOLLOW_UP_CONCERN_PREFIX}${note.nodeId}`,
    keywords: followUpKeywords(note.text),
    text: `记得他说过"${note.text.slice(0, 60)}"（${formatPlanDay(note.planDay)}），那天已经过了，想问问后来怎么样了`,
  };
  let concerns = [...cognition.concerns, concern];
  if (concerns.length > MAX_CONCERNS) {
    const weakest = cognition.concerns.reduce((low, item) => (effectiveCharge(item, now) < effectiveCharge(low, now) ? item : low));
    concerns = concerns.filter((item) => item.id !== weakest.id);
  }
  return { ...cognition, concerns, lastChange: '想起他之前说的一件事，想问问后来怎么样', updatedAt: now };
}

export function hasFollowUpConcern(cognition: CharacterCognition) {
  return cognition.concerns.some(isFollowUpConcern);
}

/** The plan's ending is known (planOutcome.ts): nothing left to ask. */
export function withoutFollowUpConcern(cognition: CharacterCognition, nodeId: string, now: number): CharacterCognition {
  const id = `${FOLLOW_UP_CONCERN_PREFIX}${nodeId}`;
  if (!cognition.concerns.some((concern) => concern.id === id)) return cognition;
  return { ...cognition, concerns: cognition.concerns.filter((concern) => concern.id !== id), updatedAt: now };
}
