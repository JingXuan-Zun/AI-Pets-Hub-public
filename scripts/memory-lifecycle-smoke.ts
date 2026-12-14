// 12-01 memory lifecycle: plans whose day is over, a memory's history, and how recall says it.
import assert from 'node:assert/strict';
import { lastMemoryEventAt, memoryApprovedAt, memoryNotedAt, withMemoryEvent, withMemoryMentions, type MemoryLedger } from '../src/neural-memory/memoryLedger';
import { formatPlanDay, isMemoryPlanPast, memoryPlanDay } from '../src/neural-memory/memoryTime';
import { describeInfluenceSource } from '../src/services/neuralPersonaChatContextAssembly';

const noted = new Date(2026, 11, 1, 20, 0).getTime(); // Tuesday 12-01 evening
const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();

// Which day a plan is for.
assert.equal(memoryPlanDay('他明天要去开会', noted), day(2026, 11, 2));
assert.equal(memoryPlanDay('他后天要考试', noted), day(2026, 11, 3));
assert.equal(memoryPlanDay('他周五要去开会', noted), day(2026, 11, 4), '12-01 is a Tuesday: 周五 = 12-04');
assert.equal(memoryPlanDay('下周五约了吃饭', noted), day(2026, 11, 11));
assert.equal(memoryPlanDay('他周二要加班', noted), day(2026, 11, 1), 'said on that weekday: that day');
assert.equal(memoryPlanDay('答应他8号陪他去买衣服', noted), day(2026, 11, 8));
assert.equal(memoryPlanDay('他3月5号生日', noted), day(2027, 2, 5), 'a date far back means next year');
assert.equal(formatPlanDay(day(2026, 11, 4)), '12月4日');

// Not plans: experiences and habits stay as they are.
assert.equal(memoryPlanDay('今天他很开心', noted), null);
assert.equal(memoryPlanDay('他爱喝咖啡', noted), null);
assert.equal(memoryPlanDay('他每周五晚上都打游戏', noted), null);
// 12-12 outside review, said on Saturday 12-12: weeks start on Monday.
{
  const sat = new Date(2026, 11, 12, 10).getTime();
  const cases: Array<[string, number | null]> = [
    ['明天要开会', day(2026, 11, 13)],
    ['周一要开会', day(2026, 11, 14)],
    ['下周一要开会', day(2026, 11, 14)],
    ['下周五要开会', day(2026, 11, 18)],
    ['下周日要见面', day(2026, 11, 20)],
    ['下个星期三要考试', day(2026, 11, 16)],
    ['下下周三要考试', day(2026, 11, 23)],
    ['这周一要交报告', day(2026, 11, 7)],
    ['本周五要交报告', day(2026, 11, 11)],
    ['这个周末要见面', day(2026, 11, 13)],
    ['下周末要见面', day(2026, 11, 20)],
    ['下个周末约了吃饭', day(2026, 11, 20)],
    ['下周要搬家', day(2026, 11, 20)],
    ['月底要交房租', day(2026, 11, 31)],
    ['下个月底要交房租', day(2027, 0, 31)],
    ['下个月5号要体检', day(2027, 0, 5)],
    ['明年1月1日要回家', day(2027, 0, 1)],
    ['每周五要值班', null],
  ];
  for (const [text, expected] of cases) assert.equal(memoryPlanDay(text, sat), expected, text);
  assert.equal(isMemoryPlanPast('下周末要见面', sat, day(2026, 11, 19)), false, 'Saturday of that weekend: not over yet');
  assert.equal(isMemoryPlanPast('下周末要见面', sat, day(2026, 11, 21)), true, 'the Monday after: over');
}

// Past only once the day is over.
assert.equal(isMemoryPlanPast('他明天要去开会', noted, day(2026, 11, 2) + 20 * 3600_000), false, 'on the day itself: not yet past');
assert.equal(isMemoryPlanPast('他明天要去开会', noted, day(2026, 11, 3) + 3600_000), true, 'the day after: past');
assert.equal(isMemoryPlanPast('他爱喝咖啡', noted, day(2027, 0, 1)), false);

// History: approval, a correction (what it said before), mentions; the correction resets "noted".
let ledger: MemoryLedger = {};
ledger = withMemoryEvent(ledger, 'm1', { at: noted, kind: 'approved' });
ledger = withMemoryEvent(ledger, 'm1', { at: noted + 86_400_000, from: '他明天要去开会', kind: 'corrected' });
ledger = withMemoryMentions(ledger, ['m1', 'm1', 'm2'], noted + 2 * 86_400_000);
assert.equal(ledger.m1.events.length, 2);
assert.equal(ledger.m1.mentions, 1, 'one mention per turn, however often it is listed');
assert.equal(ledger.m2.mentions, 1);
assert.equal(memoryNotedAt(ledger.m1, noted - 999), noted + 86_400_000, 'after a correction, the new words count from then');
assert.equal(memoryNotedAt(undefined, 5), 5);
// 12-12 outside review: a correction stays known after more than 20 later events.
{
  let l: MemoryLedger = {};
  l = withMemoryEvent(l, 'x', { at: 100, kind: 'approved' });
  l = withMemoryEvent(l, 'x', { at: 500, from: '旧的', kind: 'corrected' });
  l = withMemoryEvent(l, 'x', { at: 600, kind: 'follow-up' });
  for (let i = 0; i < 25; i += 1) l = withMemoryEvent(l, 'x', { at: 1000 + i, kind: 'checked' });
  assert.equal(l.x.events.length, 20, 'the log itself stays short');
  assert.equal(memoryNotedAt(l.x, 100), 500, 'last correction survives the log');
  assert.ok(lastMemoryEventAt(l.x, 'follow-up') > 0, 'a plan already asked about is not asked again');
  assert.equal(memoryApprovedAt(l.x), 100, 'first approval survives the log');
  assert.equal(lastMemoryEventAt(l.x, 'checked'), 1024);
  assert.equal(memoryNotedAt({ events: [{ at: 7, from: '', kind: 'corrected' }], mentions: 0 }, 1), 7, 'older ledgers without kept times still work');
}
for (let i = 0; i < 30; i += 1) ledger = withMemoryEvent(ledger, 'm3', { at: i, kind: 'approved' });
assert.equal(ledger.m3.events.length, 20, 'history is capped');

// How recall says it.
assert.match(describeInfluenceSource(['keyword-match', 'past-plan:12月2日']), /以前的安排（12月2日）.*已经过了/u);
assert.equal(describeInfluenceSource(['keyword-match']), '和这句话直接相关');
console.log('memory lifecycle smoke ok');
