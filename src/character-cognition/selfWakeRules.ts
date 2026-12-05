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

/** Her own thought at a wake. Her persona answers it; this only lays out the choice. */
export function buildWakeInstruction(input: {
  now: number;
  /** Her current mind (describeCognitionForReply). */
  mindText: string;
  notebook: NotebookEntry[];
  ownSkipped: number;
  /** Null when she may talk; otherwise why not (the user's limits). */
  noTalkReason: string | null;
  earlyBecause?: string;
  /**
   * Going online (上网学习): null = she may ask now; a reason = not now (shown only when it is
   * that the user has not answered her last time); undefined = not offered at all.
   */
  learn?: { blocked: string | null; /** Days since she last went (null: never). */ daysSince?: number | null; /** Facts about her last asks. */ notes?: string[] };
}) {
  // 12-05, user: going online is not limited — anytime, only her wish (also when she may not
  // otherwise talk right now).
  const mayLearn = input.learn?.blocked === null;
  const recent = input.notebook.slice(-5).map((entry) => `- ${describeCognitionToday(entry.at).split(' ')[0]} ${clockOf(entry.at)}：${entry.text}`);
  return [
    '（这是你自己心里的一段时间，不是用户发来的消息。）',
    `现在是${describeCognitionToday(input.now)} ${clockOf(input.now)}。你醒过来，想想接下来做什么。`,
    input.earlyBecause ? `你是因为一直惦记着“${input.earlyBecause}”才提前醒的。` : '',
    input.mindText,
    recent.length ? `你的小本子上最近写了：\n${recent.join('\n')}` : '你的小本子上还什么都没写。',
    '你可以：',
    '1. 跟用户说说话：一两句，用你平时的语气，像忽然想起来想跟用户说。',
    '2. 什么都不说：这很正常，不是每次醒来都要开口。',
    '3. 做你自己的事：在小本子上写一句（你在想什么、在做什么，或者想留着以后告诉用户的事）。',
    mayLearn ? '4. 去网上看看：有想弄明白的事、对什么好奇，或者想找点新鲜有趣的回来讲给用户听，就可以去（按你的心情和兴趣，想去就去，不想去就不去）。内容写你想看什么，一句话；会先问用户行不行。' : '',
    mayLearn && (input.learn?.daysSince === null || (input.learn?.daysSince ?? 0) >= 1)
      ? (input.learn?.daysSince === null ? '你还从来没自己去网上看过东西。' : `你已经 ${input.learn?.daysSince} 天没去网上看新东西了。`)
      : '',
    mayLearn && input.learn?.notes?.length ? `（${input.learn.notes.join('；')}。要不要再问，你自己看着办。）` : '',
    input.noTalkReason ? `现在不方便找用户说话（${input.noTalkReason}），这次在 ${mayLearn ? '2、3、4' : '2 和 3'} 里选。` : '',
    input.ownSkipped >= SELF_WAKE.remindOwnAfter ? '你已经好几次没顾上自己的事了。' : '',
    `最后想好下次什么时候再醒（${SELF_WAKE.minMinutes}～${SELF_WAKE.maxMinutes} 分钟）：心里有事就早一点，没什么事就晚一点。`,
    '只按下面的格式回答，不要写别的：',
    mayLearn ? '选择：说话 / 不说 / 自己的事 / 上网' : '选择：说话 / 不说 / 自己的事',
    mayLearn ? '内容：（说话时是对用户说的话；自己的事时是写在小本子上的一句；上网时是想看什么；不说就空着）' : '内容：（说话时是对用户说的话；自己的事时是写在小本子上的一句；不说就空着）',
    '下次：N分钟',
  ].filter(Boolean).join('\n');
}

const CHOICE_WORDS: Array<[RegExp, WakeChoice]> = [
  [/上网|网上|去看看|学习/u, 'learn'],
  [/自己的事|自己|小本子|写/u, 'own'],
  [/不说|安静|沉默|不开口/u, 'quiet'],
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
