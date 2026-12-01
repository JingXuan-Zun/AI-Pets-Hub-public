// 12-01 memory lifecycle step 6: 记忆体检 gathers what waits on the user; "still right" settles it.
import assert from 'node:assert/strict';
import type { NeuralPersonaEdge } from '../src/character-graph/neural-persona';
import { memoryCheckup } from '../src/neural-memory/memoryCheckup';
import { growthBasis, growthBasisVerdict } from '../src/neural-memory/memoryDependencies';
import { memoryCheckedAt, withMemoryEvent, type MemoryLedger } from '../src/neural-memory/memoryLedger';
import { memoryStatus, recallWeight } from '../src/neural-memory/memoryLifecycle';

const DAY = 86_400_000;
const now = new Date(2026, 11, 1, 20).getTime();

// Each flagged memory lands in one group, most pressing first; plain ones are not listed.
const status = (text: string, createdAt: number, history?: Parameters<typeof memoryStatus>[0]['history']) => memoryStatus({ createdAt, history, now, text });
const items = memoryCheckup([
  { nodeId: 'plan', status: status('他明天要去开会', now - 5 * DAY), text: '他明天要去开会' },
  { nodeId: 'old', status: status('他最近在忙毕业论文', now - 40 * DAY), text: '他最近在忙毕业论文' },
  { nodeId: 'oldAndFaded', status: status('他最近在学吉他', now - 120 * DAY), text: '他最近在学吉他' },
  { nodeId: 'faded', status: status('他爱喝咖啡', now - 120 * DAY), text: '他爱喝咖啡' },
  { nodeId: 'fine', status: status('他爱喝茶', now - 3 * DAY), text: '他爱喝茶' },
  { growth: { verdict: 'changed' }, nodeId: 'g1', status: null, text: '她开始喜欢陪他跑步' },
  { growth: { verdict: 'ok' }, nodeId: 'g2', status: null, text: '她喜欢安静' },
]);
assert.deepEqual(items.map((item) => [item.nodeId, item.kind]), [
  ['plan', 'past-plan'], ['old', 'old-update'], ['oldAndFaded', 'old-update'], ['faded', 'faded'], ['g1', 'shaky-growth'],
]);
assert.match(items[0].why, /那天已经过了/u);

// "Still right": no longer outdated, no longer fading, counts as confirmed.
const checked: MemoryLedger = withMemoryEvent({}, 'x', { at: now - DAY, kind: 'checked' });
assert.equal(memoryCheckedAt(checked.x), now - DAY);
const oldChecked = status('他最近在忙毕业论文', now - 40 * DAY, checked.x);
assert.equal(oldChecked.oldUpdateSince, undefined);
assert.equal(status('他爱喝咖啡', now - 120 * DAY, checked.x).fadedDays, undefined);
assert.equal(recallWeight(oldChecked), 1);
assert.equal(oldChecked.confirmed, true);
// A past plan stays a past plan: "still right" does not move its day.
assert.ok(status('他明天要去开会', now - 5 * DAY, checked.x).pastPlanDay);

// A growth the user checked: earlier premise changes no longer count, later ones do.
const growth = { createdAt: now - 10 * DAY, nodeId: 'g' };
const edges: NeuralPersonaEdge[] = [{ confidence: 0.85, createdAt: 1, edgeId: 'g<-a', ownerRoleId: 'r', relationType: 'supports', schemaVersion: 1, sourceNodeId: 'a', targetNodeId: 'g', updatedAt: 1, weight: 0.7 }];
const plain = { confirmed: false, contested: false, mentions: 0 };
const ledger: MemoryLedger = { a: { events: [{ at: now - 5 * DAY, from: '旧说法', kind: 'corrected' }], mentions: 0 } };
const verdict = (l: MemoryLedger, faded = false) => growthBasisVerdict(growthBasis({ alive: () => true, edges, growth, ledger: l, statusOf: () => (faded ? { ...plain, fadedDays: 100 } : plain) }));
assert.equal(verdict(ledger), 'changed');
assert.equal(verdict({ ...ledger, g: { events: [{ at: now - 2 * DAY, kind: 'checked' }], mentions: 0 } }), 'ok', 'checked after the change');
assert.equal(verdict({ ...ledger, g: { events: [{ at: now - 8 * DAY, kind: 'checked' }], mentions: 0 } }), 'changed', 'changed again after the check');
assert.equal(verdict({ g: { events: [{ at: now - 2 * DAY, kind: 'checked' }], mentions: 0 } }, true), 'ok', 'checked: shaky premises are accepted');

console.log('memory checkup smoke ok');
