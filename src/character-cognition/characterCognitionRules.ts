import {
  CONCERN_HALF_LIFE_MS,
  CONCERN_SHOWN_LIMIT,
  MAX_CONCERNS,
  type CharacterCognition,
  type CognitionConcern,
} from './characterCognitionTypes';
import { isConcernResting, letGoOfTried, lineIsAbout, markSaid, markShown, reopened } from './concernRaising';

export { isConcernResting } from './concernRaising';

// The cheap part of the cognition layer: no model calls, runs every turn. Charges leak with
// time (like a neuron's potential), topics that touch a concern feed it, and saying it out
// loud spends it. Everything here is pure so it can be tested and reasoned about.

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** "11月6日" in local time. */
export function formatCognitionDay(ms: number) {
  const date = new Date(ms);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** "11月8日 周日" — given to her with her concerns so "明天" in an older note is read right. */
export function describeCognitionToday(now: number) {
  return `${formatCognitionDay(now)} 周${WEEKDAYS[new Date(now).getDay()]}`;
}

/**
 * A concern as she reads it: with the day it was noted when that was not today. A note from
 * 11-06 saying "明天下午要去开会" was read on 11-08 as "tomorrow" again (2026-11-08).
 */
export function describeConcernWithDay(concern: Pick<CognitionConcern, 'createdAt' | 'text'>, now: number) {
  const noted = formatCognitionDay(concern.createdAt);
  if (noted !== formatCognitionDay(now)) return `${concern.text}（${noted}记下的）`;
  // 12-08: one noted at 1 a.m. read at 2 p.m. the same day looked fresh.
  return now - concern.createdAt >= STALE_STATE_MS ? `${concern.text}（今天 ${clockOf(concern.createdAt)} 记下的）` : concern.text;
}

/** Her mood and concerns older than this are told with their time, not as "此刻". */
export const STALE_STATE_MS = 3 * 60 * 60 * 1000;

function clockOf(ms: number) {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "你此刻的心情" only while it is recent; an old one is told as what it was then. */
export function describeMoodForReply(cognition: Pick<CharacterCognition, 'mood' | 'updatedAt'>, now: number) {
  const age = now - (cognition.updatedAt || 0);
  if (!cognition.updatedAt || age < STALE_STATE_MS) return `你此刻的心情：${cognition.mood.label}`;
  const when = formatCognitionDay(cognition.updatedAt) === formatCognitionDay(now) ? `今天 ${clockOf(cognition.updatedAt)}` : `${formatCognitionDay(cognition.updatedAt)} ${clockOf(cognition.updatedAt)}`;
  return `你上次（${when}，${Math.round(age / 3_600_000)} 小时前）的心情是：${cognition.mood.label}；过了这么久不一定还是这样，按现在的时间和情况重新感受`;
}

export function effectiveCharge(concern: CognitionConcern, now: number) {
  const elapsed = Math.max(0, now - concern.chargedAt);
  return concern.charge * 0.5 ** (elapsed / CONCERN_HALF_LIFE_MS);
}

function normalize(text: string) {
  return text.replace(/\s+/gu, '').toLowerCase();
}

/** The concern a piece of text touches (by its keywords), if any. */
export function concernTouchedBy(concerns: CognitionConcern[], text: string) {
  const haystack = normalize(text);
  if (!haystack) return null;
  return concerns.find((concern) => concern.keywords.some((word) => word.trim().length >= 2 && haystack.includes(normalize(word)))) ?? null;
}

/** The concerns her next reply sees (strong enough, not resting). */
function concernsForReply(cognition: CharacterCognition, now: number) {
  return cognition.concerns.filter((concern) => effectiveCharge(concern, now) >= 15 && !isConcernResting(concern, now));
}

/** 0–100: how much she wants to say something right now. */
export function urgeToSpeak(cognition: CharacterCognition, now: number) {
  const strongest = cognition.concerns.reduce((max, concern) => Math.max(max, effectiveCharge(concern, now)), 0);
  return Math.round(Math.min(100, strongest + cognition.mood.intensity * 10));
}

/** Re-bases charges to `now` (so stored numbers stay meaningful) and keeps the strongest three. */
export function settleConcerns(concerns: CognitionConcern[], now: number) {
  return concerns
    .map((concern) => ({ ...concern, charge: Math.round(effectiveCharge(concern, now)), chargedAt: now }))
    .filter((concern) => concern.charge >= 3)
    .sort((left, right) => right.charge - left.charge)
    .slice(0, MAX_CONCERNS);
}

/**
 * After a turn: what the user said feeds the concern it touches; what she said herself spends
 * it (she brought it up, so it is no longer pressing).
 */
export function applyTurnToCognition(cognition: CharacterCognition, turn: { userText?: string; herText?: string }, now: number): CharacterCognition {
  // A user's answer to something she just raised (even a vague one) is not new interest in it.
  const fed = turn.userText ? concernTouchedBy(cognition.concerns.filter((concern) => !isConcernResting(concern, now)), turn.userText) : null;
  const spent = new Set(turn.herText ? cognition.concerns.filter((concern) => lineIsAbout(concern, turn.herText ?? '')).map((concern) => concern.id) : []);
  // The user talks about it: not something she keeps pressing on them.
  const takenUp = new Set(turn.userText ? cognition.concerns.filter((concern) => concernTouchedBy([concern], turn.userText ?? '')).map((concern) => concern.id) : []);
  const open = turn.userText ? reopened(cognition, turn.userText) : cognition;
  // What this reply had in front of her (only her own reply, not other characters hearing it).
  const shown = turn.herText !== undefined ? new Set(concernsForReply(cognition, now).map((concern) => concern.id)) : new Set<string>();
  if (!fed && !spent.size && !takenUp.size && !shown.size) return open;
  const concerns = cognition.concerns.map((concern) => {
    let charge = effectiveCharge(concern, now);
    if (fed?.id === concern.id) charge = Math.min(100, charge + 20);
    if (spent.has(concern.id)) charge *= 0.3;
    const shownCount = (concern.shownCount ?? 0) + (shown.has(concern.id) ? 1 : 0);
    const next = { ...concern, charge: Math.round(charge), chargedAt: now, shownCount, ...(takenUp.has(concern.id) ? { tries: 0 } : {}) };
    if (spent.has(concern.id)) return markSaid(next, now, takenUp.has(concern.id));
    // In front of her long enough without her using it: rest.
    return shownCount >= CONCERN_SHOWN_LIMIT ? markShown(next, now) : next;
  });
  return letGoOfTried({ ...open, concerns }, now);
}

/** What her reply sees (only she sees her own). Short, and only when there is something on her mind. */
export function describeCognitionForReply(cognition: CharacterCognition, now: number) {
  const concerns = concernsForReply(cognition, now).map((concern) => describeConcernWithDay(concern, now));
  // "想对用户说说话" because of something resting would bring it back the other way.
  const resting = [...cognition.concerns.filter((concern) => isConcernResting(concern, now)), ...(cognition.letGo ?? [])];
  const toward = cognition.toward && !resting.some((topic) => lineIsAbout(topic, cognition.toward?.why ?? '')) ? cognition.toward : null;
  const parts = [
    `今天是${describeCognitionToday(now)}`,
    describeMoodForReply(cognition, now),
    concerns.length ? `你心里惦记着：${concerns.join('；')}` : '',
    toward ? `你想对${toward.target === 'user' ? '用户' : toward.target}说说话（${toward.why}）` : '',
  ].filter(Boolean);
  const text = `（这是你自己此刻的心里，只有你知道，不要直接念出来；合适的时候自然地带进话里：${parts.join('。')}。）`;
  return text.length > 380 ? `${text.slice(0, 378)}…）` : text;
}

/**
 * Group chat: how much this character's own mind adds to her turn score, on top of the
 * existing rules (being addressed still wins). At most +30 for wanting to talk, +15 when
 * the topic touches what she is thinking about, +10 when the last speaker wants to talk to her.
 */
export function groupAttentionBonus(options: {
  cognition: CharacterCognition | null;
  lastSpeakerCognition?: CharacterCognition | null;
  name: string;
  now: number;
  topicText: string;
}) {
  const { cognition, lastSpeakerCognition, name, now, topicText } = options;
  const reasons: string[] = [];
  let bonus = 0;
  if (cognition) {
    const urge = Math.round(urgeToSpeak(cognition, now) * 0.3);
    if (urge > 0) { bonus += urge; reasons.push('cognition-urge'); }
    if (concernTouchedBy(cognition.concerns, topicText)) { bonus += 15; reasons.push('concern-topic'); }
  }
  if (lastSpeakerCognition?.toward && lastSpeakerCognition.toward.target === name) {
    bonus += 10;
    reasons.push('wanted-by-speaker');
  }
  return { bonus, reasons };
}
