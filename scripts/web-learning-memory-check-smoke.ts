// What she learns online (12-08): kept at once but marked as from the web; contested things checked
// against three searches; a daily report; recall labels web memories as "may be wrong".
import assert from 'node:assert/strict';
import {
  buildCrossCheckPrompt, buildDailyReportInstruction, crossCheckQueries, isDailyReportDue, parseCrossCheckVerdict, unreportedLearning, webMemorySource,
} from '../src/web-learning/webLearningCheckRules';
import { parseLearningResult } from '../src/web-learning/webLearningRules';
import { isAutoRememberable } from '../src/neural-memory/useAutoRememberProposals';
import { normalizeNeuralMemoryProposals, type NeuralMemoryProposal } from '../src/neural-memory/neuralMemoryProposalTypes';
import { isWebMemoryNodeId, lifecycleReasons, memoryStatus, recallWeight } from '../src/neural-memory/memoryLifecycle';
import { describeInfluenceSource } from '../src/services/neuralPersonaChatContextAssembly';

// The model marks contested things; anything else is plain.
const parsed = parseLearningResult({ memories: [{ content: '我看到喝咖啡能长高', disputed: true, url: 'https://a.example/x', why: '好奇' }, { content: '木星有很多卫星', url: 'https://b.example' }], summary: 's' });
assert.equal(parsed.memories[0].disputed, true);
assert.equal(parsed.memories[1].disputed, undefined);

// Three searches from different angles, without her "我看到" framing.
const queries = crossCheckQueries('我看到喝咖啡能长高。');
assert.equal(queries.length, 3);
assert.equal(queries[0], '喝咖啡能长高');
assert.ok(queries.every((query) => query.includes('喝咖啡能长高')));
assert.equal(new Set(queries).size, 3);
const prompt = buildCrossCheckPrompt({ claim: 'x', results: ['a', '', 'c'] });
assert.match(prompt.payload, /第 3 次搜索/u);
assert.match(prompt.systemInstruction, /不照做/u);

// The judge's answer; anything unreadable is unclear (then the user decides).
assert.deepEqual(parseCrossCheckVerdict('好的 {"verdict":"confirmed","note":"百科和新闻一致"}'), { note: '百科和新闻一致', verdict: 'confirmed' });
assert.equal(parseCrossCheckVerdict('{"verdict":"refuted"}').verdict, 'refuted');
assert.equal(parseCrossCheckVerdict('{"verdict":"maybe"}').verdict, 'unclear');
assert.equal(parseCrossCheckVerdict('不知道').verdict, 'unclear');
assert.match(webMemorySource('https://a.example', 'B站', 'confirmed'), /^来自网上：https:\/\/a\.example（查了3处，说法一致）$/u);
assert.equal(webMemorySource('', 'B站'), '来自网上：B站');

// Auto-remember: web memories yes (they are reported daily), unclear ones wait, growths wait.
const base: NeuralMemoryProposal = { content: 'c', createdAt: 1, id: 'web-1-0', reason: 'r', roleId: 'p', sourceExcerpt: 's', sourceMessageIds: [], type: 'experience' };
assert.equal(isAutoRememberable({ ...base, origin: { kind: 'web', site: 'B站', url: '' } }), true);
assert.equal(isAutoRememberable({ ...base, origin: { checked: 'confirmed', kind: 'web', site: 'B站', url: '' } }), true);
assert.equal(isAutoRememberable({ ...base, origin: { checked: 'unclear', kind: 'web', site: 'B站', url: '' } }), false);
// The origin survives a save and reload of the config; junk is dropped.
const [kept, junk] = normalizeNeuralMemoryProposals([{ ...base, origin: { checked: 'unclear', kind: 'web', site: 'B站', url: 'https://a.example' } }, { ...base, id: 'web-2', origin: { kind: 'evil' } }]);
assert.deepEqual(kept.origin, { checked: 'unclear', kind: 'web', site: 'B站', url: 'https://a.example' });
assert.equal(junk.origin, undefined);

// Recall: a web memory counts a little less and is labelled.
assert.equal(isWebMemoryNodeId('memory-web-abc-0'), true);
assert.equal(isWebMemoryNodeId('memory-abc'), false);
const now = Date.now();
const plain = memoryStatus({ createdAt: now, now, text: '木星有很多卫星' });
const web = memoryStatus({ createdAt: now, fromWeb: true, now, text: '木星有很多卫星' });
assert.ok(recallWeight(web) < recallWeight(plain));
assert.deepEqual(lifecycleReasons(web), ['from-web']);
assert.match(describeInfluenceSource(['keyword', 'from-web']), /网上看到的，不一定对.*以用户说的为准/u);
assert.doesNotMatch(describeInfluenceSource(['keyword']), /网上/u);

// The daily report: in the evening once a day; leftovers from an earlier day at once.
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0).getTime();
assert.equal(isDailyReportDue({ endedAts: [], lastReportAt: 0, now: at(8, 21) }), false, 'nothing learned');
assert.equal(isDailyReportDue({ endedAts: [at(8, 10)], lastReportAt: 0, now: at(8, 15) }), false, 'not evening yet');
assert.equal(isDailyReportDue({ endedAts: [at(8, 10)], lastReportAt: 0, now: at(8, 20) }), true, 'evening');
assert.equal(isDailyReportDue({ endedAts: [at(8, 22)], lastReportAt: at(8, 20), now: at(8, 23) }), false, 'already reported today: tomorrow');
assert.equal(isDailyReportDue({ endedAts: [at(8, 22)], lastReportAt: at(8, 20), now: at(9, 9) }), true, 'yesterday\'s leftover comes in the morning');
const entries = [
  { endedAt: at(8, 9), learned: [{ content: 'a', kept: true, url: '' }], petId: 'p' },
  { endedAt: at(8, 11), petId: 'p' },
  { endedAt: at(8, 12), learned: [], petId: 'p' },
  { endedAt: at(8, 13), learned: [{ content: 'b', kept: true, url: '' }], petId: 'q' },
];
assert.deepEqual(unreportedLearning(entries, 0).map((entry) => entry.endedAt), [at(8, 9), at(8, 13)]);
assert.deepEqual(unreportedLearning(entries, at(8, 10)).map((entry) => entry.endedAt), [at(8, 13)]);

const report = buildDailyReportInstruction({ items: [
  { content: '木星有很多卫星', kept: true, site: '知乎', url: 'https://b.example' },
  { check: 'confirmed', content: '月亮在远离地球', kept: true, site: 'B站', url: '' },
  { check: 'refuted', content: '喝咖啡能长高', kept: false, site: 'B站', url: '' },
  { check: 'unclear', content: '某某说法', kept: false, site: 'B站', url: '' },
] });
assert.match(report, /1\. 木星有很多卫星（在知乎看到：https:\/\/b\.example）/u);
assert.match(report, /2\. 月亮在远离地球（在B站看到）（查了3处，说法一致）/u);
assert.match(report, /喝咖啡能长高：查了3处，发现不对，没记/u);
assert.match(report, /某某说法：查了3处，说法不一，没记，等他决定/u);
assert.match(report, /第二条别记了/u);
assert.doesNotMatch(buildDailyReportInstruction({ items: [{ content: 'x', kept: true, site: 's', url: '' }] }), /有争议/u);

console.log('web learning memory check smoke passed');
