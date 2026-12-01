// 12-01 living brain: everyday synonyms reach memories worded differently; plain keyword recall misses them.
import assert from 'node:assert/strict';
import { createReadonlyNeuralPersonaGraphStore, DEFAULT_NEURAL_PERSONA_CONFIG, type NeuralPersonaGraphSnapshot, type NeuralPersonaNode } from '../src/character-graph/neural-persona';
import { buildLivingNeuralContext, emptyNeuralActivity, retrieveWithSynonyms } from '../src/neural-memory/neuralActivity';
import { singleCharExpansions, synonymExpansions } from '../src/neural-memory/synonyms';

// Expansion rules.
assert.ok(synonymExpansions('最近老是睡不着').includes('失眠'));
assert.ok(!synonymExpansions('最近老是睡不着').includes('睡不着'), 'not what was said');
assert.deepEqual(synonymExpansions('这道题好困难'), [], '困难 is not 困');
assert.ok(synonymExpansions('好困啊').includes('犯困'), '困 as a word');
assert.deepEqual(synonymExpansions('周日和妈妈视频了').filter((word) => /周|星期/u.test(word)), [], 'no day words');
assert.ok(!synonymExpansions('睡不着').includes('困'), 'one-character words are never searched on their own');
assert.deepEqual(singleCharExpansions('我家猫咪今天好乖'), ['猫']);
assert.deepEqual(singleCharExpansions('好困啊，犯困'), [], 'only safe nouns (猫, 狗), never 困');

// Recall: memories worded one way, the user says it another way.
const now = Date.UTC(2026, 11, 1, 12);
const node = (nodeId: string, text: string, tag: string): NeuralPersonaNode => ({ activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: now - 86_400_000, currentActivation: 0, decayRate: 0.02, influenceSummary: text, nodeId, ownerRoleId: 'r', plasticity: 0.3, protected: false, schemaVersion: 1, scope: 'private', stability: 0.6, status: 'active', tags: [{ canonicalId: tag, label: tag, source: 'user', status: 'active' }] as never, type: 'experience', updatedAt: now });
const memories = [
  node('insomnia', '他压力大时会失眠', '失眠'),
  node('mom', '他妈妈住在老家，每周视频通话', '妈妈'),
  node('quit', '他一直想辞职换个轻松点的活', '辞职'),
  node('trip', '约好明年春天一起去旅行', '旅行'),
  node('stomach', '他有胃病，饿久了会胃疼', '胃疼'),
  node('cat', '他养了一只橘猫叫团子', '猫'),
  node('latte', '他每天早上要喝一杯咖啡', '咖啡'),
  node('boss', '他的领导开会很爱拖堂', '领导'),
  node('decoy', '他在学吉他', '吉他'),
];
const graph = { createdAt: 0, edges: [], graphVersion: 'syn', nodes: memories, roleId: 'r', schemaVersion: 1 } as unknown as NeuralPersonaGraphSnapshot;
const built = createReadonlyNeuralPersonaGraphStore(graph, DEFAULT_NEURAL_PERSONA_CONFIG);
assert.ok(built.valid);
const store = built.store!;
const cases: Array<[string, string]> = [
  ['最近老是睡不着', 'insomnia'],
  ['昨天和老妈打了电话', 'mom'],
  ['真的不想干了，想离职', 'quit'],
  ['好想出去玩啊', 'trip'],
  ['胃痛得厉害', 'stomach'],
  ['我家猫咪今天好乖', 'cat'],
  ['早上来杯拿铁', 'latte'],
  ['上司又找我谈话了', 'boss'],
];
const input = (query: string) => ({ groupIds: [], includePrivate: true, now, query, requestId: query, roleId: 'r', sessionId: 's', subgroupIds: [], turnId: query }) as never;
let plainHits = 0; let synonymHits = 0;
for (const [query, want] of cases) {
  const picked = buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input: input(query), now, state: emptyNeuralActivity(), store }).contribution.influences.map((item) => item.nodeId);
  if (picked.includes(want)) synonymHits += 1;
  // Plain keyword recall: the same, but searching only what was said.
  const plain = buildLivingNeuralContext({ config: DEFAULT_NEURAL_PERSONA_CONFIG, input: input(query), now, seeds: retrieveWithSynonyms(DEFAULT_NEURAL_PERSONA_CONFIG, { ...input(query), query: `${query}` } as never, store).filter((seed) => !seed.reason.some((reason) => reason.startsWith('synonym:'))), state: emptyNeuralActivity(), store }).contribution.influences.map((item) => item.nodeId);
  if (plain.includes(want)) plainHits += 1;
  assert.ok(!picked.includes('decoy'), `${query}: an unrelated memory stays out`);
}
console.log(`synonym recall: plain ${plainHits}/${cases.length} → with synonyms ${synonymHits}/${cases.length}`);
assert.equal(synonymHits, cases.length, 'all differently worded memories are found (猫咪 → 猫 too)');
assert.ok(synonymHits > plainHits);
console.log('synonym recall smoke ok');
