// 12-01 memory lifecycle step 3: associated memories weighed too, fading, past plans → asking how it went.
import assert from 'node:assert/strict';
import { createReadonlyNeuralPersonaGraphStore, DEFAULT_NEURAL_PERSONA_CONFIG, type NeuralPersonaEdge, type NeuralPersonaGraphSnapshot, type NeuralPersonaNode } from '../src/character-graph/neural-persona';
import type { CharacterCognition } from '../src/character-cognition/characterCognitionTypes';
import { pickFollowUp, withFollowUpConcern, hasFollowUpConcern } from '../src/neural-memory/memoryFollowUp';
import { memoryLastLiveAt, withMemoryRecalls } from '../src/neural-memory/memoryLedger';
import { memoryStatus, recallWeight } from '../src/neural-memory/memoryLifecycle';
import { buildLivingNeuralContext, emptyNeuralActivity, storeWithTrust } from '../src/neural-memory/neuralActivity';

const DAY = 86_400_000;
const now = new Date(2026, 11, 1, 20).getTime();

// --- 1. Associated memories are weighed too.
const node = (nodeId: string, text: string): NeuralPersonaNode => ({ activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: now - DAY, currentActivation: 0, decayRate: 0.02, influenceSummary: text, nodeId, ownerRoleId: 'pet-1', plasticity: 0.3, protected: false, schemaVersion: 1, scope: 'private', stability: 0.6, status: 'active', tags: [], type: 'preference', updatedAt: now - DAY });
const edge = (edgeId: string, sourceNodeId: string, targetNodeId: string): NeuralPersonaEdge => ({ confidence: 0.8, createdAt: 1, edgeId, ownerRoleId: 'pet-1', relationType: 'associated-with', schemaVersion: 1, sourceNodeId, targetNodeId, updatedAt: 1, weight: 0.6 });
const graph = { createdAt: 0, edges: [edge('a-b', 'a', 'b')], graphVersion: 'g1', nodes: [node('a', '他爱喝咖啡'), node('b', '他常去楼下那家店')], roleId: 'pet-1', schemaVersion: 1 } as unknown as NeuralPersonaGraphSnapshot;
const built = createReadonlyNeuralPersonaGraphStore(graph, DEFAULT_NEURAL_PERSONA_CONFIG);
assert.ok(built.valid);
const store = built.store!;
assert.equal(storeWithTrust(store, () => 0.5).getNode('b')!.confidence, 0.4, 'trust scales confidence');
assert.equal(storeWithTrust(store, undefined), store, 'no weights: same store');
const input = { groupIds: [], includePrivate: true, now, query: '咖啡', requestId: 'r', roleId: 'pet-1', sessionId: 's', subgroupIds: [], turnId: 't' };
const scoreOfB = (weights: Record<string, number>) => buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input: input as never, now, seedWeight: (id) => weights[id] ?? 1, state: emptyNeuralActivity(), store }).contribution.influences.find((item) => item.nodeId === 'b')?.intensity;
const plainB = scoreOfB({});
assert.ok(plainB !== undefined && plainB > 0, 'b comes up by association');
const weighedB = scoreOfB({ b: 0.7 });
assert.ok(weighedB === undefined || weighedB < plainB!, 'a contested memory reached by association counts less too');

// --- 2. Fading: quiet for 90+ days → weaker; recall or mention keeps it fresh; permanent never fades.
const fresh = memoryStatus({ createdAt: now - 100 * DAY, history: { events: [], lastRecalledAt: now - 5 * DAY, mentions: 0 }, now, text: '他爱喝咖啡' });
assert.equal(fresh.fadedDays, undefined, 'recalled 5 days ago: not fading');
const faded = memoryStatus({ createdAt: now - 100 * DAY, now, text: '他爱喝咖啡' });
assert.equal(faded.fadedDays, 100);
assert.equal(recallWeight(faded), 0.9);
const fadedMore = memoryStatus({ createdAt: now - 200 * DAY, now, text: '他爱喝咖啡' });
assert.equal(recallWeight(fadedMore), 0.8);
assert.equal(memoryStatus({ createdAt: now - 200 * DAY, now, protected: true, text: '他爱喝咖啡' }).fadedDays, undefined, 'permanent memories never fade');
const ledger = withMemoryRecalls({}, ['a', 'a'], now);
assert.equal(ledger.a.lastRecalledAt, now);
assert.equal(ledger.a.mentions, 0, 'recall is not a mention');
assert.equal(memoryLastLiveAt(ledger.a, now - 300 * DAY), now);

// --- 3. Past plans → she wants to ask how it went (once, recent ones only).
const notedYesterdayMorning = new Date(2026, 10, 29, 10).getTime(); // 11-29: "明天" = 11-30, past on 12-01
const notes = [
  { createdAt: notedYesterdayMorning, nodeId: 'interview', text: '他明天要去开会' },
  { createdAt: now - 30 * DAY, nodeId: 'old', text: '他明天要去体检' }, // long past: too late to ask
  { createdAt: now - DAY, nodeId: 'coffee', text: '他爱喝咖啡' },
  { createdAt: now, nodeId: 'future', text: '他后天要考试' },
];
const pick = pickFollowUp(notes, {}, now);
assert.equal(pick?.nodeId, 'interview');
assert.equal(pickFollowUp(notes, { interview: { events: [{ at: now, kind: 'follow-up' }], mentions: 0 } }, now), null, 'asked once only');
const cognition = { baseline: { defaultMood: '平静', neverNegativeTowardUser: false, rules: [] }, concerns: [], roleId: 'pet-1', updatedAt: 0 } as unknown as CharacterCognition;
const minded = withFollowUpConcern(cognition, pick!, now);
assert.equal(minded.concerns.length, 1);
assert.match(minded.concerns[0].text, /开会.*后来怎么样/u);
assert.ok(minded.concerns[0].charge > 50, 'strong enough that she brings it up herself');
assert.ok(minded.concerns[0].keywords.includes('开会'));
assert.ok(hasFollowUpConcern(minded));
assert.equal(withFollowUpConcern(minded, { ...pick!, nodeId: 'x' }, now), minded, 'one follow-up at a time');

console.log('memory lifecycle 3 smoke ok');
