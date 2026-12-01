import type { MemoryLedger } from './memoryLedger';
import { memoryNotedAt } from './memoryLedger';
import { formatPlanDay, isMemoryPlanPast, memoryPlanDay } from './memoryTime';

// Memory lifecycle step 5 (2026-12-01): a plan gets its ending. "他明天要去开会" stays a past plan
// until the user says how it went; when a new memory proposal reads like the outcome of a past plan
// ("他开会过了，拿到了offer"), approving it rewrites the plan into the outcome in place — one
// memory, its history keeps what the plan said (a 'corrected' event). No model: shared event words
// plus finished-sounding wording, and only plans whose day is over.

const DAY_WORDS = /大后天|后天|明天|明早|明晚|今天|今晚|今早|待会|一会儿|(?:下)?(?:周|星期|礼拜)[一二三四五六日天]|这周末|周末|下周|(?:\d{1,2}月)?\d{1,2}[号日]/gu;
/** Little words that say nothing about which event it is. */
const NOISE = new Set([...'他她我你们的了要去会来在和跟把被就也还都很说想得着过呢吧啊又']);
/** Sounds finished: it happened, or it was called off or moved. */
const DONE_WORDS = /了|过|完|结果|后来|成功|失败|顺利|通过|没过|挂了|取消|推迟|延期|改到|没去|没成/u;

/**
 * Who it was with and counting words say nothing about which matter it is (lifecycle benchmark,
 * 12-01: "他朋友阿强也养了一只猫" was taken for the ending of "他周六约了朋友吃火锅" via 朋友).
 */
const PEOPLE_AND_COUNTS = /男朋友|女朋友|朋友|同事|同学|室友|妈妈|爸爸|父母|弟弟|妹妹|哥哥|姐姐|老婆|老公|家人|老师|领导|[一两三几每][个只家杯件位条次份顿]/gu;

/** The event's own characters (day words, people, counting words and little words removed). */
export function eventCore(text: string) {
  return [...text.normalize('NFKC').replace(DAY_WORDS, '').replace(PEOPLE_AND_COUNTS, ' ').replace(/[\s\p{P}\p{S}\d]/gu, ' ')]
    .map((char) => (NOISE.has(char) ? ' ' : char)).join('');
}

/** Longest run of characters both contain, in order and together (e.g. 开会). */
export function sharedRun(left: string, right: string) {
  let best = '';
  for (let i = 0; i < left.length; i += 1) {
    for (let j = i + best.length + 1; j <= left.length; j += 1) {
      const piece = left.slice(i, j);
      if (piece.includes(' ')) break; // pieces never cross a removed word
      if (right.includes(piece)) best = piece;
      else break;
    }
  }
  return best;
}

/** The past plan this new memory tells the ending of, or null. */
export function findPlanForOutcome(
  newText: string,
  memories: Array<{ nodeId: string; text: string; createdAt?: number }>,
  ledger: MemoryLedger,
  now: number,
) {
  if (!DONE_WORDS.test(newText)) return null;
  // A fresh plan ("他下周要去开会") is not an ending, unless it says the old one was moved.
  // A day that is already over ("12月2日去开会了") is the ending's date, not a new plan.
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const newDay = memoryPlanDay(newText, now);
  if (newDay !== null && newDay >= today.getTime() && !/取消|推迟|延期|改到/u.test(newText)) return null;
  const core = eventCore(newText);
  const matches = memories
    .flatMap((memory) => {
      const notedAt = memoryNotedAt(ledger[memory.nodeId], memory.createdAt ?? now);
      if (!isMemoryPlanPast(memory.text, notedAt, now)) return [];
      const shared = sharedRun(eventCore(memory.text), core);
      if (shared.length < 2) return [];
      const askedAbout = Boolean(ledger[memory.nodeId]?.events.some((event) => event.kind === 'follow-up'));
      return [{ askedAbout, day: memoryPlanDay(memory.text, notedAt)!, memory, shared }];
    })
    // The one she asked about first, then the most shared, then the most recent.
    .sort((left, right) => Number(right.askedAbout) - Number(left.askedAbout) || right.shared.length - left.shared.length || right.day - left.day);
  const best = matches[0];
  return best ? { day: formatPlanDay(best.day), memory: best.memory, shared: best.shared } : null;
}
