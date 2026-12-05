// Audit 12-01 item 10 (2026-12-03): the model, not word lists, says what a new memory replaces.
import assert from 'node:assert/strict';
import { parseNeuralMemoryJudgement, rankKnownMemories } from '../src/neural-memory/neuralMemoryProposalJudge';
import { markMemoryConflicts } from '../src/neural-memory/memoryConflictProposal';

// Many memories: the one about what is being talked about comes first, so the model sees it.
const filler = Array.from({ length: 60 }, (_, index) => `测试记忆第${index}条，关于天气和散步`);
const ranked = rankKnownMemories([...filler, '他每天早上要喝一杯咖啡'], '我最近不喝咖啡了，改喝茶');
assert.equal(ranked[0], '他每天早上要喝一杯咖啡', 'the related memory is first');
assert.equal(ranked.length, 61, 'nothing is dropped, only reordered');
assert.deepEqual(rankKnownMemories(['甲事', '乙事'], '完全无关'), ['甲事', '乙事'], 'ties keep their order');

// The model says it is the outcome of the plan; the ending words are not needed ("黄了" is not one).
const now = new Date(2026, 11, 3, 12).getTime();
const plan = { createdAt: new Date(2026, 10, 28).getTime(), nodeId: 'n-plan', text: '他12月1日要去开会' };
const input = { knownMemories: [plan.text], messages: [{ createdAt: now, id: 'm1', petId: 'p', role: 'user' as const, text: '开会黄了' }], roleId: 'p', roleName: '她' };
const parsed = parseNeuralMemoryJudgement(
  JSON.stringify({ proposals: [{ content: '他12月1日的开会没过', outcome: true, reason: '开会结果', replaces: 0, type: 'experience' }] }),
  input as never, { createId: () => 'x', now },
);
assert.equal(parsed[0].outcomeHint, true);
const [marked] = markMemoryConflicts(parsed, [plan], { ledger: {}, now });
assert.equal(marked.replacesNodeId, 'n-plan', 'the plan is rewritten with its ending');
assert.equal(marked.outcomeOfPlanDay, '12月1日', 'the day comes from the plan');
assert.equal('outcomeHint' in marked, false, 'the transient hint is not stored');

// Without "outcome" it is a plain change of the named memory.
const [changed] = markMemoryConflicts(parseNeuralMemoryJudgement(
  JSON.stringify({ proposals: [{ content: '他换到另一家公司上班了', replaces: 0, type: 'experience' }] }),
  { ...input, knownMemories: ['他在一家小公司上班'] } as never, { createId: () => 'y', now },
), [{ nodeId: 'n-job', text: '他在一家小公司上班' }], { ledger: {}, now });
assert.equal(changed.replacesNodeId, 'n-job');
assert.equal(changed.outcomeOfPlanDay, undefined);
console.log('memory judge ranking smoke ok');
