// When a memory's plan is over (2026-12-01, the memory lifecycle: a memory is a claim about the
// world, and some claims stop being "upcoming"). "他明天要去开会" noted on 12-01 means 12-02;
// after that day it is a past plan: still remembered (she can ask how it went), but never again
// treated as something still ahead. Worked out from the words and the day it was noted; nothing is
// stored and nothing is hidden. Only clear, relative day words are read; anything vague is left alone.

const DAY_MS = 86_400_000;
const WEEKDAYS: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

function startOfDay(ms: number) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

// Only memories that are about something to do or happen ("要去开会", "约了吃饭"), not
// experiences that mention a day ("今天他很开心").
const PLAN_WORDS = /要|会去|会来|打算|准备|计划|安排|约了|约好|约定|得去|记得|提醒|答应|考试|开会|开会|出发|回来|见面|搬家|上班|值班|加班|生日|预约|截止|交/u;

/** The day the plan in this memory is for (local midnight), or null when it names none. */
export function memoryPlanDay(text: string, notedAt: number): number | null {
  if (!PLAN_WORDS.test(text)) return null;
  const noted = startOfDay(notedAt);
  if (/大后天/u.test(text)) return noted + 3 * DAY_MS;
  if (/后天/u.test(text)) return noted + 2 * DAY_MS;
  if (/明天|明早|明晚/u.test(text)) return noted + DAY_MS;
  if (/今天|今晚|今早|今天下午|待会|一会儿/u.test(text)) return noted;
  const weekday = text.match(/(下)?(?:周|星期|礼拜)([一二三四五六日天])/u);
  if (weekday) {
    const target = WEEKDAYS[weekday[2]];
    const today = new Date(noted).getDay();
    // 周X: the next such day (that same day when said on it); 下周X: one week later.
    const ahead = (target - today + 7) % 7 + (weekday[1] ? 7 : 0);
    return noted + ahead * DAY_MS;
  }
  if (/这周末|周末/u.test(text)) {
    const today = new Date(noted).getDay();
    return noted + ((7 - today) % 7) * DAY_MS; // Sunday
  }
  if (/下周/u.test(text)) return noted + 7 * DAY_MS;
  const day = text.match(/(?:(\d{1,2})月)?(\d{1,2})[号日]/u);
  if (day) {
    const date = new Date(noted);
    const month = day[1] ? Number(day[1]) - 1 : date.getMonth();
    const target = new Date(date.getFullYear(), month, Number(day[2]));
    if (target.getTime() < noted - 31 * DAY_MS) target.setFullYear(target.getFullYear() + 1);
    return target.getTime();
  }
  return null;
}

/** A plan whose day is over (the day after it has begun). */
export function isMemoryPlanPast(text: string, notedAt: number, now: number) {
  const day = memoryPlanDay(text, notedAt);
  return day !== null && startOfDay(now) > day;
}

export function formatPlanDay(day: number) {
  const date = new Date(day);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

// How someone is doing "lately" ("他最近在忙毕业论文", "她现在在减肥") is true for a while, not
// forever. Noted long ago and not brought up since, it may have changed: she may check in passing
// instead of stating it as fact (12-01, memory lifecycle step 2).
const CURRENT_STATE = /最近|现在|目前|这段时间|这阵子|这几天|近来|正在|还在/u;
export const OLD_STATE_DAYS = 30;

export function isMemoryStateOld(text: string, notedAt: number, lastMentionAt: number | undefined, now: number) {
  if (!CURRENT_STATE.test(text) || memoryPlanDay(text, notedAt) !== null) return false;
  return now - Math.max(notedAt, lastMentionAt ?? 0) > OLD_STATE_DAYS * DAY_MS;
}
