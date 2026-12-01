// 12-01 lifecycle step 7 fixes (found by scripts/benchmark/lifecycle-bench.ts):
// a change said in other words, people words are not "the same matter", the model may name what it replaces.
import assert from 'node:assert/strict';
import { markMemoryConflicts } from '../src/neural-memory/memoryConflictProposal';
import { findSupersededMemory } from '../src/neural-memory/memorySupersede';
import { parseNeuralMemoryJudgement } from '../src/neural-memory/neuralMemoryProposalJudge';
import { findPlanForOutcome } from '../src/neural-memory/planOutcome';

const notes = [
  { nodeId: 'coffee', text: '他每天早上要喝一杯美式咖啡' },
  { nodeId: 'cat', text: '他养了一只橘猫叫团子' },
  { nodeId: 'job', text: '他在一家游戏公司做策划' },
  { nodeId: 'shop', text: '他家楼下新开了一家茶饮店' },
];

// A change in other words.
assert.equal(findSupersededMemory('他不喝咖啡了，改喝茶', notes)?.memory.nodeId, 'coffee');
assert.equal(findSupersededMemory('他戒咖啡了', notes)?.memory.nodeId, 'coffee');
// Not a change, or not clearly one matter.
assert.equal(findSupersededMemory('他也爱喝咖啡', notes), null, 'no change words');
assert.equal(findSupersededMemory('他朋友阿强也养了一只猫', notes), null, 'new fact, no change');
assert.equal(findSupersededMemory('他换工作了，去了一家银行做柜员', notes), null, '"一家" is a counting word, not the matter');

// People words do not make an ending of a plan.
const now = new Date(2026, 6, 20, 20).getTime();
const plans = [{ createdAt: new Date(2026, 6, 1, 10).getTime(), nodeId: 'hotpot', text: '他周六约了朋友吃火锅' }];
assert.equal(findPlanForOutcome('他朋友阿强也养了一只猫', plans, {}, now), null);
assert.equal(findPlanForOutcome('和朋友吃火锅吃得很开心，吃完还去唱了歌', plans, {}, now)?.memory.nodeId, 'hotpot', 'the event itself still matches');

// The judging model names what it replaces, by index; only a real known memory counts.
const input = { declinedMemories: [], knownMemories: notes.map((note) => note.text), knownTopics: [], messages: [{ id: 'm1', role: 'user', text: '我换工作了，去银行当柜员' }], roleId: 'pet-1', roleName: '测试' } as never;
const parsed = parseNeuralMemoryJudgement(JSON.stringify({ proposals: [
  { content: '他换工作了，去了一家银行做柜员', replaces: 2, type: 'fact' },
  { content: '他最近在学吉他', replaces: 99, type: 'fact' },
] }), input, { createId: (() => { let n = 0; return () => `p${++n}`; })(), now });
parsed.push(...parseNeuralMemoryJudgement(JSON.stringify({ proposals: [{ content: '他喜欢晴天', replaces: 'coffee', type: 'fact' }] }), input, { createId: () => 'p3', now }));
assert.equal(parsed[0].replacesHint, notes[2].text);
assert.equal(parsed[1].replacesHint, undefined, 'index out of range');
assert.equal(parsed[2].replacesHint, undefined, 'not an index');
const marked = markMemoryConflicts(parsed, notes, { ledger: {}, now });
assert.equal(marked[0].replacesNodeId, 'job');
assert.equal('replacesHint' in marked[0], false, 'the hint is not kept');
assert.equal(marked[1].replacesNodeId, undefined);
// Rules still work without a hint.
const [coffee] = markMemoryConflicts([{ ...parsed[1], content: '他不喝咖啡了，改喝茶' }], notes, { ledger: {}, now });
assert.equal(coffee.replacesNodeId, 'coffee');
assert.match(coffee.reason, /咖啡.*变了/u);

console.log('memory supersede smoke ok');
