// 12-01 memory lifecycle: plans whose day is over, a memory's history, and how recall says it.
import assert from 'node:assert/strict';
import { memoryNotedAt, withMemoryEvent, withMemoryMentions, type MemoryLedger } from '../src/neural-memory/memoryLedger';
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
for (let i = 0; i < 30; i += 1) ledger = withMemoryEvent(ledger, 'm3', { at: i, kind: 'approved' });
assert.equal(ledger.m3.events.length, 20, 'history is capped');

// How recall says it.
assert.match(describeInfluenceSource(['keyword-match', 'past-plan:12月2日']), /以前的安排（12月2日）.*已经过了/u);
assert.equal(describeInfluenceSource(['keyword-match']), '和这句话直接相关');
console.log('memory lifecycle smoke ok');
