// 12-01 living brain: memories named together by their own tags wire at once; mentions in two turns
// in a row wire half a step; a shared common word or a long gap does not.
import assert from 'node:assert/strict';
import { directRecalls, emptyNeuralActivity, learnedWeight, LIVING_BRAIN, noteNeuralRecall, pairKey, recallToNote } from '../src/neural-memory/neuralActivity';

const now = Date.UTC(2026, 11, 1, 12);
const MIN = 60_000;
const influences = (items: Array<[string, number, string[]]>) => ({ contribution: { influences: items.map(([nodeId, intensity, reason]) => ({ intensity, nodeId, reason })) } });

// directRecalls: the user's own words; tagged = named by the memory's own topic tag.
const direct = directRecalls(influences([['a', 0.9, ['tag-match', 'keyword-match']], ['b', 0.8, ['keyword-match']], ['c', 0.7, ['propagated:associated-with']], ['w', 0.6, ['warm']]]));
assert.deepEqual(direct, { ids: ['a', 'b'], tagged: ['a'] });

// Named together by tags in one message: learned at once.
let state = noteNeuralRecall(emptyNeuralActivity(), ['overtime', 'stomach'], now, { ids: ['overtime', 'stomach'], tagged: ['overtime', 'stomach'] });
assert.ok(learnedWeight(state, pairKey('overtime', 'stomach'), now) >= LIVING_BRAIN.learnedLinkMin, 'one time is enough');
// Recalled together, but one only by a common word: still needs repeats.
state = noteNeuralRecall(emptyNeuralActivity(), ['brother', 'library'], now, { ids: ['brother', 'library'], tagged: ['brother'] });
assert.ok(learnedWeight(state, pairKey('brother', 'library'), now) < LIVING_BRAIN.learnedLinkMin);

// Two turns in a row: half a step; it remembers last turn's mentions.
state = noteNeuralRecall(emptyNeuralActivity(), ['coffee'], now, { ids: ['coffee'], tagged: ['coffee'] });
assert.deepEqual(state.lastDirect, { at: now, ids: ['coffee'], tagged: ['coffee'] });
state = noteNeuralRecall(state, ['insomnia'], now + 2 * MIN, { ids: ['insomnia'], tagged: [] });
const once = learnedWeight(state, pairKey('coffee', 'insomnia'), now + 2 * MIN);
assert.ok(Math.abs(once - LIVING_BRAIN.hebbRate * LIVING_BRAIN.sequenceRate) < 1e-9, 'half a Hebb step');
assert.ok(once < LIVING_BRAIN.learnedLinkMin, 'a one-off pair does not count yet');
// Again in later talks: it grows past the bar.
let later = state;
for (let talk = 1; talk <= 3; talk += 1) {
  const at = now + talk * 3_600_000;
  later = noteNeuralRecall(later, ['coffee'], at, { ids: ['coffee'], tagged: [] });
  later = noteNeuralRecall(later, ['insomnia'], at + MIN, { ids: ['insomnia'], tagged: [] });
}
assert.ok(learnedWeight(later, pairKey('coffee', 'insomnia'), now + 3 * 3_600_000 + MIN) >= LIVING_BRAIN.learnedLinkMin, 'habitual pair is learned');

// Too long between turns: no wiring. A turn naming nothing keeps the last mentions.
const gap = noteNeuralRecall(noteNeuralRecall(emptyNeuralActivity(), ['coffee'], now, { ids: ['coffee'], tagged: [] }), ['insomnia'], now + 30 * MIN, { ids: ['insomnia'], tagged: [] });
assert.equal(gap.links[pairKey('coffee', 'insomnia')], undefined);
const quiet = noteNeuralRecall(noteNeuralRecall(emptyNeuralActivity(), ['coffee'], now, { ids: ['coffee'], tagged: [] }), [], now + MIN, { ids: [], tagged: [] });
assert.deepEqual(quiet.lastDirect?.ids, ['coffee']);
// Old callers (no direct info) still work.
assert.ok(noteNeuralRecall(emptyNeuralActivity(), ['x', 'y'], now).links[pairKey('x', 'y')]);

console.log('cross-turn hebb smoke ok');

// Just said (12-01): what the user named by tag in the turn right before stays in the talk for one turn.
{
  const { createReadonlyNeuralPersonaGraphStore, DEFAULT_NEURAL_PERSONA_CONFIG } = await import('../src/character-graph/neural-persona');
  const { buildLivingNeuralContext } = await import('../src/neural-memory/neuralActivity');
  const mk = (nodeId: string, text: string, tag: string) => ({ activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: now - 86_400_000, currentActivation: 0, decayRate: 0.02, influenceSummary: text, nodeId, ownerRoleId: 'r', plasticity: 0.3, protected: false, schemaVersion: 1, scope: 'private', stability: 0.6, status: 'active', tags: [{ canonicalId: tag, label: tag, source: 'user', status: 'active' }], type: 'experience', updatedAt: now });
  const graph = { createdAt: 0, edges: [], graphVersion: 'js', nodes: [mk('insomnia', '他压力大时会失眠', '失眠'), mk('coffee', '他每天早上要喝一杯咖啡', '咖啡'), mk('guitar', '他在学吉他', '吉他')], roleId: 'r', schemaVersion: 1 };
  const store = createReadonlyNeuralPersonaGraphStore(graph as never, DEFAULT_NEURAL_PERSONA_CONFIG).store!;
  const ask = (query: string, at: number, state: ReturnType<typeof emptyNeuralActivity>) => {
    const result = buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input: { groupIds: [], includePrivate: true, now: at, query, requestId: query, roleId: 'r', sessionId: 's', subgroupIds: [], turnId: query } as never, now: at, state, store });
    return { ids: result.contribution.influences.map((item) => item.nodeId), next: noteNeuralRecall(state, recallToNote(result), at, directRecalls(result)) };
  };
  const first = ask('昨晚又失眠了', now, emptyNeuralActivity());
  assert.ok(first.ids.includes('insomnia'));
  const second = ask('是不是咖啡喝多了', now + MIN, first.next);
  assert.ok(second.ids.includes('coffee') && second.ids.includes('insomnia'), 'the insomnia just said stays beside coffee');
  const third = ask('换个话题，吉他练得怎么样', now + 2 * MIN, second.next);
  const fourth = ask('吉他弦断了', now + 3 * MIN, third.next);
  assert.ok(!fourth.ids.includes('insomnia'), 'gone after a topic switch');
  const late = ask('是不是咖啡喝多了', now + 20 * MIN, first.next);
  assert.ok(!late.ids.includes('insomnia'), 'not after a long pause');
  console.log('just said ok');
}
