// 12-01 memory lifecycle step 4: a growth rests on the memories it grew from; when they move, it is flagged.
import assert from 'node:assert/strict';
import type { NeuralPersonaEdge } from '../src/character-graph/neural-persona';
import { growthBasis, growthBasisVerdict } from '../src/neural-memory/memoryDependencies';
import { lifecycleReasons, memoryStatus, recallWeight, type MemoryStatus } from '../src/neural-memory/memoryLifecycle';
import type { MemoryLedger } from '../src/neural-memory/memoryLedger';
import { describeInfluenceSource } from '../src/services/neuralPersonaChatContextAssembly';

const DAY = 86_400_000;
const now = new Date(2026, 11, 1, 20).getTime();
const growth = { createdAt: now - 10 * DAY, nodeId: 'g' };
const supports = (from: string): NeuralPersonaEdge => ({ confidence: 0.85, createdAt: 1, edgeId: `g<-${from}`, ownerRoleId: 'r', relationType: 'supports', schemaVersion: 1, sourceNodeId: from, targetNodeId: 'g', updatedAt: 1, weight: 0.7 });
const edges = [supports('a'), supports('b'), supports('c'), { ...supports('x'), relationType: 'associated-with' } as NeuralPersonaEdge];
const plain: MemoryStatus = { confirmed: false, contested: false, mentions: 0 };
const all = () => true;

// Premises hold → ok; 'associated-with' links are not premises.
const ok = growthBasis({ alive: all, edges, growth, ledger: {}, statusOf: () => plain });
assert.equal(ok.total, 3);
assert.equal(growthBasisVerdict(ok), 'ok');

// Corrected after the growth was made → changed (with what it said back then); a correction before does not count.
const ledger: MemoryLedger = {
  a: { events: [{ at: now - 2 * DAY, from: '他不爱运动', kind: 'corrected' }], mentions: 0 },
  b: { events: [{ at: now - 20 * DAY, from: '早就改了', kind: 'corrected' }], mentions: 0 },
};
const changed = growthBasis({ alive: all, edges, growth, ledger, statusOf: () => plain });
assert.deepEqual(changed.changed, [{ from: '他不爱运动', nodeId: 'a' }]);
assert.equal(growthBasisVerdict(changed), 'changed');

// Half or more shaky (contested / fading / outdated) → weak; one of three → still ok.
const shaky = (ids: string[]) => (id: string) => (ids.includes(id) ? { ...plain, fadedDays: 120 } : plain);
assert.equal(growthBasisVerdict(growthBasis({ alive: all, edges, growth, ledger: {}, statusOf: shaky(['a', 'b']) })), 'weak');
assert.equal(growthBasisVerdict(growthBasis({ alive: all, edges, growth, ledger: {}, statusOf: shaky(['a']) })), 'ok');

// Deleted premises do not count; all gone → none (the existing "依据都删掉了" flag).
assert.equal(growthBasis({ alive: (id) => id === 'c', edges, growth, ledger: {}, statusOf: () => plain }).total, 1);
assert.equal(growthBasisVerdict(growthBasis({ alive: () => false, edges, growth, ledger: {}, statusOf: () => plain })), 'none');

// Recall: a shaky basis counts less and the prompt says not to be too sure.
const status = { ...memoryStatus({ createdAt: now - DAY, now, text: '她开始喜欢陪他跑步' }), shakyBasis: true };
assert.equal(recallWeight(status), 0.85);
assert.deepEqual(lifecycleReasons(status), ['shaky-basis']);
assert.match(describeInfluenceSource(['keyword-match', 'shaky-basis']), /后来有的改了.*别把这条说得太肯定/u);

// 12-08: a growth drawn from what she read online carries that source.
const web = (ids: string[]) => (id: string) => (ids.includes(id) ? { ...plain, fromWeb: true } : plain);
assert.equal(growthBasis({ alive: all, edges, growth, ledger: {}, statusOf: web(['a', 'b', 'c']) }).fromWeb, growthBasis({ alive: all, edges, growth, ledger: {}, statusOf: () => plain }).total);
assert.equal(growthBasis({ alive: all, edges, growth, ledger: {}, statusOf: () => plain }).fromWeb, 0);

console.log('memory dependencies smoke ok');
