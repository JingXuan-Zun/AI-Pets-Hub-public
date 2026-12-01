// 12-01 memory lifecycle step 2: old "lately" updates, contested memories, evidence-weighted recall.
import assert from 'node:assert/strict';
import { createReadonlyNeuralPersonaGraphStore, DEFAULT_NEURAL_PERSONA_CONFIG, type NeuralPersonaGraphSnapshot, type NeuralPersonaNode } from '../src/character-graph/neural-persona';
import { lifecycleReasons, memoryStatus, recallWeight } from '../src/neural-memory/memoryLifecycle';
import { buildLivingNeuralContext, emptyNeuralActivity } from '../src/neural-memory/neuralActivity';
import { isMemoryStateOld } from '../src/neural-memory/memoryTime';
import { describeInfluenceSource } from '../src/services/neuralPersonaChatContextAssembly';

const DAY = 86_400_000;
const now = new Date(2026, 11, 1, 20).getTime();

// Old "lately" updates: noted over 30 days ago and not mentioned since.
assert.equal(isMemoryStateOld('他最近在忙毕业论文', now - 40 * DAY, undefined, now), true);
assert.equal(isMemoryStateOld('他最近在忙毕业论文', now - 40 * DAY, now - 3 * DAY, now), false, 'brought up recently: still current');
assert.equal(isMemoryStateOld('他最近在忙毕业论文', now - 10 * DAY, undefined, now), false);
assert.equal(isMemoryStateOld('他爱喝咖啡', now - 400 * DAY, undefined, now), false, 'not an update: lasting preference');
assert.equal(isMemoryStateOld('他最近明天要开会', now - 40 * DAY, undefined, now), false, 'a plan is handled as a plan');

// One status, one weight.
const plain = memoryStatus({ createdAt: now - DAY, now, text: '他爱喝咖啡' });
assert.equal(recallWeight(plain), 1);
const contested = memoryStatus({ contested: true, createdAt: now - DAY, now, text: '他爱喝咖啡' });
assert.equal(recallWeight(contested), 0.7);
assert.deepEqual(lifecycleReasons(contested), ['contested']);
const old = memoryStatus({ createdAt: now - 40 * DAY, now, text: '他最近在忙毕业论文' });
assert.ok(old.oldUpdateSince);
assert.equal(recallWeight(old), 0.85);
const often = memoryStatus({ createdAt: now - DAY, history: { events: [{ at: now - DAY, kind: 'approved' }], mentions: 4 }, now, text: '他爱喝咖啡' });
assert.equal(often.confirmed, true);
assert.equal(recallWeight(often), 1.1);

// Prompt wording.
assert.match(describeInfluenceSource(['keyword-match', 'old-update:10月22日']), /10月22日记的近况.*可能已经变了/u);
assert.match(describeInfluenceSource(['keyword-match', 'contested']), /别把这条说得太肯定/u);

// Recall: two memories match "咖啡" equally; the contested one ranks lower once weighed.
const node = (nodeId: string, text: string): NeuralPersonaNode => ({ activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: now - DAY, currentActivation: 0, decayRate: 0.02, influenceSummary: text, nodeId, ownerRoleId: 'pet-1', plasticity: 0.3, protected: false, schemaVersion: 1, scope: 'private', stability: 0.6, status: 'active', tags: [], type: 'preference', updatedAt: now - DAY });
const graph = { createdAt: 0, edges: [], graphVersion: 'g1', nodes: [node('a', '他爱喝咖啡'), node('b', '他喝咖啡加奶')], roleId: 'pet-1', schemaVersion: 1 } as unknown as NeuralPersonaGraphSnapshot;
const store = createReadonlyNeuralPersonaGraphStore(graph, DEFAULT_NEURAL_PERSONA_CONFIG);
assert.ok(store.valid);
const input = { groupIds: [], includePrivate: true, now, query: '咖啡', requestId: 'r', roleId: 'pet-1', sessionId: 's', subgroupIds: [], turnId: 't' };
const rank = (weights: Record<string, number>) => buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input: input as never, now, seedWeight: (id) => weights[id] ?? 1, state: emptyNeuralActivity(), store: store.store! }).contribution.influences.map((item) => item.nodeId);
const plainOrder = rank({});
assert.equal(plainOrder.length, 2, 'both come up');
const first = plainOrder[0];
const reordered = rank({ [first]: 0.7 });
assert.notEqual(reordered[0], first, 'the contested memory drops below the other');
console.log('memory lifecycle 2 smoke ok');
