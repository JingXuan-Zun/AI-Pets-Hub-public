// She schedules herself (2026-11-25, learned from Albion; user chose "she sets it" + "her own
// thing = write in her notebook"). The heartbeat only checks once a minute without the model;
// when her own wake time comes (or a concern builds up enough to wake her early) she gets one
// call to decide: talk to the user, stay quiet, or do her own thing (a line in her notebook),
// and when to wake next. The user's limits (proactiveSpeechRules) stay hard rules: when she may
// not talk right now she is told so and picks between the other two.
//
// Prompts are written as her own thought and say plainly that saying nothing is fine.

import { describeCognitionToday } from './characterCognitionRules';

const MINUTE_MS = 60_000;

export const SELF_WAKE = {
  minMinutes: 20,
  maxMinutes: 240,
  defaultMinutes: 60,
  /** First wake after start (or after the switch is turned on), plus a stagger per character. */
  firstWakeMinutes: 30,
  staggerMinutes: 7,
  /** A concern this strong wakes her before her own time (the old rule, kept). */
  earlyWakeCharge: 50,
  /** Not woken early again within this time of her last wake. */
  earlyWakeGapMs: 20 * MINUTE_MS,
  /** Her own things untouched this many wakes in a row → the prompt reminds her. */
  remindOwnAfter: 3,
  /** Nothing but the notebook this many wakes in a row → she is told so, as a fact. */
  remindOtherAfter: 4,
  notebookMax: 30,
  /** Cost guard: wake calls per character per day. */
  perDayWakes: 24,
} as const;

// 'learn' (12-05, user): she wants to go online and look at something; she asks the user first
// (webLearningWake). It used to be a 90-minute timer that asked for her.
export type WakeChoice = 'talk' | 'quiet' | 'own' | 'learn';

export interface NotebookEntry {
  at: number;
  text: string;
}

export interface SelfWakeState {
  roleId: string;
  nextWakeAt: number;
  /** Wakes in a row where she did not do her own thing. */
  ownSkipped: number;
  notebook: NotebookEntry[];
  /** Wake times of the last two days (for the daily cap and the panel). */
  wakes: Array<{ at: number; choice: WakeChoice }>;
}

export interface WakeAnswer {
  choice: WakeChoice;
  /** What she says (talk) or writes (own). */
  text: string;
  nextMinutes: number;
}

export function newSelfWakeState(roleId: string, now: number, index = 0): SelfWakeState {
  return {
    nextWakeAt: now + (SELF_WAKE.firstWakeMinutes + index * SELF_WAKE.staggerMinutes) * MINUTE_MS,
    notebook: [],
    ownSkipped: 0,
    roleId,
    wakes: [],
  };
}

function startOfLocalDay(now: number) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

export function wakesToday(state: SelfWakeState, now: number) {
  const dayStart = startOfLocalDay(now);
  return state.wakes.filter((wake) => wake.at >= dayStart).length;
}

/**
 * Who wakes at this heartbeat (at most one): early wakes by a strong concern first, then the one
 * whose own time passed longest ago. Null when nobody is due.
 */
export function pickWaker(now: number, candidates: Array<{ roleId: string; state: SelfWakeState; charge: number }>) {
  const open = candidates.filter((item) => wakesToday(item.state, now) < SELF_WAKE.perDayWakes);
  const lastWakeAt = (state: SelfWakeState) => state.wakes.reduce((max, wake) => Math.max(max, wake.at), 0);
  const early = open
    .filter((item) => item.state.nextWakeAt > now && item.charge >= SELF_WAKE.earlyWakeCharge && now - lastWakeAt(item.state) >= SELF_WAKE.earlyWakeGapMs)
    .sort((left, right) => right.charge - left.charge)[0];
  if (early) return { early: true, roleId: early.roleId };
  const due = open
    .filter((item) => item.state.nextWakeAt <= now)
    .sort((left, right) => left.state.nextWakeAt - right.state.nextWakeAt)[0];
  return due ? { early: false, roleId: due.roleId } : null;
}

/** The soonest next wake, for "why nobody spoke": "小玲 20:15 醒". */
export function soonestWake(candidates: Array<{ name: string; state: SelfWakeState }>) {
  const next = [...candidates].sort((left, right) => left.state.nextWakeAt - right.state.nextWakeAt)[0];
  if (!next) return null;
  const time = new Date(next.state.nextWakeAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${next.name} ${time} 醒`;
}

function clockOf(now: number) {
  const date = new Date(now);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** How many of her last wakes in a row went into the notebook. */
export function notebookInARow(state: Pick<SelfWakeState, 'wakes'>) {
  const last = [...state.wakes].reverse().findIndex((wake) => wake.choice !== 'own');
  return last < 0 ? state.wakes.length : last;
}

/**
 * Her own time at a wake (12-28). On the user's pet 67 wakes in two days gave 52 notebook lines and
 * 2 wishes to go online, and no trip in the 17 days before, although it was always open to her: it
 * stood last in one list with "talk to the user". Now talking is settled first, and what is left is hers.
 */
function ownTimeLines(input: { learn?: { daysSince?: number | null; notes?: string[]; seen?: string[] }; mayLearn: boolean; notebookInARow: number }) {
  const { learn, mayLearn } = input;
  return [
    '- 歇着：什么都不做。这很正常。',
    '- 写本子：在小本子上写一句（你在想什么、在做什么，或者想留着以后告诉用户的事）。',
    mayLearn ? '- 上网：这会儿真有想弄明白的、想看的，才去网上看看，没有就不去。可以是最近聊到时心里一动的，也可以和谁都没关系，是你这样的人会好奇的。写一句你想看什么，会先问用户行不行。' : '',
    mayLearn && learn?.seen?.length ? `你最近去看过：${learn.seen.join('、')}。看过的就翻篇了，再去就看别的。` : '',
    mayLearn && learn?.daysSince === null ? '你还从来没自己去网上看过东西。' : '',
    mayLearn && (learn?.daysSince ?? 0) >= 1 ? `你已经 ${learn?.daysSince} 天没去网上看新东西了。` : '',
    mayLearn && learn?.notes?.length ? `（${learn.notes.join('；')}。要不要再问，你自己看着办。）` : '',
    input.notebookInARow >= SELF_WAKE.remindOtherAfter ? `你最近 ${input.notebookInARow} 次醒来都在写小本子。` : '',
  ];
}

/** Her own thought at a wake. Her persona answers it; this only lays out the choice. */
export function buildWakeInstruction(input: {
  now: number;
  /** Her current mind (describeCognitionForReply). */
  mindText: string;
  notebook: NotebookEntry[];
  notebookInARow?: number;
  ownSkipped: number;
  /** Null when she may talk; otherwise why not (the user's limits). */
  noTalkReason: string | null;
  earlyBecause?: string;
  /**
   * Going online (上网学习): null = she may ask now; a reason = not now; undefined = not offered.
   * 12-05, user: not limited — anytime, only her wish (also when she may not otherwise talk now).
   */
  learn?: { blocked: string | null; /** Days since she last went (null: never). */ daysSince?: number | null; /** Facts about her last asks. */ notes?: string[]; /** What she looked at lately. */ seen?: string[] };
}) {
  const mayLearn = input.learn?.blocked === null;
  const mayTalk = !input.noTalkReason;
  const recent = input.notebook.slice(-5).map((entry) => `- ${describeCognitionToday(entry.at).split(' ')[0]} ${clockOf(entry.at)}：${entry.text}`);
  const choices = [mayTalk ? '说话' : '', '歇着', '写本子', mayLearn ? '上网' : ''].filter(Boolean).join(' / ');
  const contents = [mayTalk ? '说话时是对用户说的话' : '', mayLearn ? '上网时是想看什么' : '', '写本子时是写下的那一句', '歇着就空着'].filter(Boolean).join('；');
  return [
    '（这是你自己心里的一段时间，不是用户发来的消息。）',
    `现在是${describeCognitionToday(input.now)} ${clockOf(input.now)}。你醒过来。`,
    input.earlyBecause ? `你是因为一直惦记着“${input.earlyBecause}”才提前醒的。` : '',
    input.mindText,
    recent.length ? `你的小本子上最近写了：\n${recent.join('\n')}` : '你的小本子上还什么都没写。',
    mayTalk ? '想跟用户说说话，就选“说话”：一两句，用你平时的语气，像忽然想起来想跟用户说。' : `现在不方便找用户说话（${input.noTalkReason}）。`,
    `${mayTalk ? '这会儿不想说，' : ''}这段时间就是你自己的，不用哄谁，也不用向谁交代。按你的性格和这会儿的心情挑一样：`,
    ...ownTimeLines({ learn: input.learn, mayLearn, notebookInARow: input.notebookInARow ?? 0 }),
    input.ownSkipped >= SELF_WAKE.remindOwnAfter ? '你已经好几次没顾上自己的事了。' : '',
    `最后想好下次什么时候再醒（${SELF_WAKE.minMinutes}～${SELF_WAKE.maxMinutes} 分钟）：心里有事就早一点，没什么事就晚一点。`,
    '只按下面的格式回答，不要写别的：',
    `选择：${choices}`,
    `内容：（${contents}）`,
    '下次：N分钟',
  ].filter(Boolean).join('\n');
}

const CHOICE_WORDS: Array<[RegExp, WakeChoice]> = [
  [/上网|网上|去看看|学习/u, 'learn'],
  [/自己的事|自己|本子|写/u, 'own'],
  [/歇|不说|安静|沉默|不开口|什么都不/u, 'quiet'],
  [/说话|开口|跟.*说/u, 'talk'],
];

/** Reads her answer; anything unclear becomes "quiet" so nothing odd is ever said out loud. */
export function parseWakeAnswer(raw: string, mayTalk: boolean, mayLearn = false): WakeAnswer {
  const text = raw.replace(/\r/gu, '');
  const field = (name: string) => {
    const match = text.match(new RegExp(`${name}[ \\t]*[:：][ \\t]*([^\\n]*)`, 'u'));
    return match ? match[1].trim() : null;
  };
  const choiceText = field('选择') ?? '';
  let choice: WakeChoice = 'quiet';
  for (const [pattern, value] of CHOICE_WORDS) {
    if (pattern.test(choiceText)) { choice = value; break; }
  }
  const content = (field('内容') ?? '').replace(/^[（(].*[)）]$/u, '').replace(/^["“”]|["“”]$/gu, '').trim();
  const minutesMatch = (field('下次') ?? '').match(/(\d+(?:\.\d+)?)\s*(小时|h|分钟|分|min)?/iu);
  let minutes: number = SELF_WAKE.defaultMinutes;
  if (minutesMatch) {
    const value = Number(minutesMatch[1]);
    minutes = /小时|h/iu.test(minutesMatch[2] ?? '') ? value * 60 : value;
  }
  minutes = Math.round(Math.min(SELF_WAKE.maxMinutes, Math.max(SELF_WAKE.minMinutes, Number.isFinite(minutes) ? minutes : SELF_WAKE.defaultMinutes)));
  if ((choice === 'talk' && !mayTalk) || (choice === 'learn' && !mayLearn) || (choice !== 'quiet' && !content)) choice = 'quiet';
  return { choice, nextMinutes: minutes, text: choice === 'quiet' ? '' : content.slice(0, 300) };
}

/** Her state after a wake. */
export function applyWakeAnswer(state: SelfWakeState, answer: WakeAnswer, now: number): SelfWakeState {
  const keepFrom = now - 2 * 24 * 60 * MINUTE_MS;
  return {
    ...state,
    nextWakeAt: now + answer.nextMinutes * MINUTE_MS,
    notebook: answer.choice === 'own'
      ? [...state.notebook, { at: now, text: answer.text }].slice(-SELF_WAKE.notebookMax)
      : state.notebook,
    // Going to look at something she is curious about is her own thing too.
    ownSkipped: answer.choice === 'own' || answer.choice === 'learn' ? 0 : state.ownSkipped + 1,
    wakes: [...state.wakes.filter((wake) => wake.at >= keepFrom), { at: now, choice: answer.choice }],
  };
}
