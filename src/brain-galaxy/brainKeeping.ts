// How the brain keeps itself (2026-11-23, user): the memory strip holds new memories for two
// days and works out where each belongs and whether it must be kept forever; the deletion strip
// patrols for memories that seem useless, holds them and asks the user. Only the judging lives
// here; the scene shows it. With real memories these become her own judgements (model-made).

export type PermanentGuess = 'yes' | 'ask' | 'no';

/** Days a new memory waits on the memory strip before it goes into the brain. */
export const PENDING_DAYS = 2;
/** After an unanswered report, the next reminder comes this many days later; at most this many. */
export const REMIND_AFTER_DAYS = 3;
export const MAX_REMINDERS = 2;
/** A memory the user chose to keep is not flagged again for this long. */
export const KEPT_DAYS = 30;

/**
 * Must this never be forgotten, however rarely it is used? Yes when the user asked for it or it
 * is important by nature (health, dates, family facts, promises); "ask" when it carries strong
 * feeling but is not clearly one of those; otherwise an ordinary memory.
 */
export function guessPermanent(text: string): PermanentGuess {
  if (/记住|别忘|不要忘|很重要|一定要记|千万要记|过敏|生日|纪念日|忌口|吃药|手术|病史|血型|答应|约定|承诺|保证/u.test(text)) return 'yes';
  if (/最重要|难过|伤心|哭|害怕|特别开心|永远|一辈子|梦想/u.test(text)) return 'ask';
  return 'no';
}

function pieces(text: string) {
  const clean = text.replace(/[\s，。！？、：,.!?:「」]/gu, '');
  const set = new Set<string>();
  for (let i = 0; i < clean.length - 1; i += 1) set.add(clean.slice(i, i + 2));
  return set;
}

const CATEGORY_HINTS: Array<[RegExp, string]> = [
  [/妈|爸|家里|亲戚|妹|弟|哥|姐|猫|狗/u, '你和家人'],
  [/工作|项目|公司|同事|上班|开会|课|考试|截止/u, '工作学习'],
  [/病|药|睡|过敏|医院|身体|运动|累/u, '健康身体'],
  [/吃|喝|游戏|音乐|喜欢|讨厌|衣服/u, '喜好习惯'],
  [/旅行|老家|去了|海边|店|地方/u, '地点旅行'],
  [/计划|目标|存钱|梦想|想学|想做/u, '梦想计划'],
];

/**
 * Where a new memory most likely belongs: the topic sharing the most words with it, or a
 * category hinted by its words, else this month's diary.
 */
export function predictGroup(text: string, groups: Array<{ name: string; topics: string[] }>) {
  const mine = pieces(text);
  let best: { category: string; topic: string; score: number } | null = null;
  for (const group of groups) {
    for (const topic of group.topics) {
      let score = 0;
      for (const piece of pieces(topic)) if (mine.has(piece)) score += 3;
      for (const piece of pieces(group.name)) if (mine.has(piece)) score += 1;
      if (score > 0 && (!best || score > best.score)) best = { category: group.name, score, topic };
    }
  }
  if (best) return { category: best.category, topic: best.topic };
  for (const [hint, category] of CATEGORY_HINTS) {
    const group = groups.find((item) => item.name === category);
    if (hint.test(text) && group?.topics.length) return { category, topic: group.topics[0] };
  }
  const diary = groups.find((item) => item.name === '经历日记');
  return { category: diary?.name ?? groups[0]?.name ?? '新的记忆', topic: diary?.topics[0] ?? groups[0]?.topics[0] ?? '其他' };
}

/** Does this look useless? Old, unimportant and barely connected. Permanent ones never are. */
export function looksUseless(memory: { importance: number; birth: number; permanent?: boolean }, linkCount: number) {
  return !memory.permanent && memory.importance < 0.12 && memory.birth < 0.4 && linkCount <= 2;
}
