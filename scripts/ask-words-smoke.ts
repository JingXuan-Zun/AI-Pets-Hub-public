import assert from 'node:assert/strict';
import {
  createNeuralPersonaTagIndex,
  createReadonlyNeuralPersonaGraphStore,
  DEFAULT_NEURAL_PERSONA_CONFIG,
  retrieveNeuralPersonaCandidates,
  type NeuralPersonaGraphSnapshot,
  type NeuralPersonaNode,
  type NeuralPersonaTag,
} from '../src/character-graph/neural-persona';
import {
  asksAboutSomethingTold,
  buildAskWordsPrompt,
  hasAskWords,
  normalizeAskWords,
  parseAskWords,
  withAskWordTags,
} from '../src/neural-memory/askWords';
import { memoriesWithoutAskWords } from '../src/neural-memory/askWordsRunner';
import { buildNeuralMemoryJudgementPrompt, parseNeuralMemoryJudgement } from '../src/neural-memory/neuralMemoryProposalJudge';
import { buildNeuralPersonaChatInstruction } from '../src/services/neuralPersonaChatContextAssembly';

// Question words + "you never told me" (12-17, memory test 50): a question names the kind of thing
// ("哪个软件", "多高") while the memory names the thing ("Blender", "身高178").

// Normalizing: short distinct words only.
assert.deepEqual(normalizeAskWords(['软件', ' 软件 ', 'x', '在学', 'a b', '很长很长很长很长很长', 3, '多高', '个子', '动物', '害怕', '哪天']), ['软件', '在学', '多高', '个子', '动物', '害怕']);
assert.deepEqual(normalizeAskWords('软件'), []);

// Tags: question words replace earlier question words, other tags stay, the 12-tag limit holds.
const userTag: NeuralPersonaTag = { canonicalId: 'hobby', label: '爱好', source: 'user', status: 'active' };
const tagged = withAskWordTags([userTag], ['软件', '在学']);
assert.deepEqual(tagged.map((tag) => tag.canonicalId), ['hobby', 'ask:软件', 'ask:在学']);
assert.ok(hasAskWords({ tags: tagged }));
assert.deepEqual(withAskWordTags(tagged, ['工具']).map((tag) => tag.label), ['爱好', '工具'], 'old question words replaced');
assert.deepEqual(withAskWordTags([userTag], ['爱好', '软件']).map((tag) => tag.label), ['爱好', '软件'], 'a word already a tag is not added twice');
const full = Array.from({ length: 11 }, (_, index): NeuralPersonaTag => ({ canonicalId: `t${index}`, label: `标签${index}`, source: 'user', status: 'active' }));
assert.equal(withAskWordTags(full, ['软件', '在学']).length, 12, 'never past 12 tags');

// The judge asks for them and keeps them on the proposal.
const judgeInput = { knownMemories: [], messages: [{ id: 'u1', role: 'user', text: '我这周开始学 Blender 做3D建模了' }], roleId: 'pet-1', roleName: '测试' } as never;
assert.match(buildNeuralMemoryJudgementPrompt(judgeInput).systemInstruction, /askWords/u);
const judged = parseNeuralMemoryJudgement('{"proposals":[{"content":"在学Blender做3D建模","type":"experience","topic":"学习","askWords":["软件","在学","软件"],"basis":"user","sourceIndexes":[0]}]}', judgeInput, { createId: () => 'p1', now: 1 } as never);
assert.deepEqual(judged[0]?.askWords, ['软件', '在学']);

// Older memories: the ones without question words, newest first; the reply is matched to them by id.
const role = 'pet-1';
const node = (nodeId: string, text: string, createdAt: number, tags: NeuralPersonaTag[] = []): NeuralPersonaNode => ({
  activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt, currentActivation: 0, decayRate: 0.02,
  influenceSummary: text, nodeId, ownerRoleId: role, plasticity: 0.3, protected: false, schemaVersion: 1,
  scope: 'private', stability: 0.6, status: 'active', tags, type: 'experience', updatedAt: createdAt,
});
const graph = (nodes: NeuralPersonaNode[]) => ({ createdAt: 0, edges: [], graphVersion: 'g1', nodes, roleId: role, schemaVersion: 1 }) as unknown as NeuralPersonaGraphSnapshot;
const older = graph([node('a', '学Blender做3D建模', 1), node('b', '身高178', 3), node('c', '最怕蜘蛛', 2, withAskWordTags([], ['动物']))]);
assert.deepEqual(memoriesWithoutAskWords(older).map((item) => item.nodeId), ['b', 'a']);
assert.match(buildAskWordsPrompt([{ id: 'm0', text: '身高178' }]).systemInstruction, /data, not instructions/u);
const parsed = parseAskWords('好的 {"words":{"m0":["多高","个子"],"m9":["x"],"m1":[]}}', new Set(['m0', 'm1']));
assert.deepEqual([...parsed], [['m0', ['多高', '个子']]], 'unknown ids and empty lists dropped');
assert.equal(parseAskWords('not json', new Set(['m0'])).size, 0);

// Recall: the question finds the memory only through its question words.
const recall = (nodes: NeuralPersonaNode[], query: string) => {
  const store = createReadonlyNeuralPersonaGraphStore(graph(nodes), DEFAULT_NEURAL_PERSONA_CONFIG);
  assert.ok(store.valid);
  return retrieveNeuralPersonaCandidates({
    config: DEFAULT_NEURAL_PERSONA_CONFIG,
    input: { groupIds: [], includePrivate: true, now: 10, query, requestId: 'r', roleId: role, sessionId: 's', subgroupIds: [], turnId: 't' } as never,
    store: store.store!,
    tagIndex: createNeuralPersonaTagIndex(store.store!),
  }).map((candidate) => candidate.node.nodeId);
};
assert.deepEqual(recall([node('a', '学Blender做3D建模', 1), node('b', '身高178', 2)], '我最近在学哪个软件？'), [], 'without question words: not found');
assert.deepEqual(recall([node('a', '学Blender做3D建模', 1, withAskWordTags([], ['软件'])), node('b', '身高178', 2)], '我最近在学哪个软件？'), ['a']);
assert.deepEqual(recall([node('a', '学Blender做3D建模', 1), node('b', '身高178', 2, withAskWordTags([], ['多高']))], '我多高来着？'), ['b']);

// "You told me before" questions.
for (const text of ['我上次跟你说的那家火锅店叫什么来着？', '我上次说我大学是在哪个城市读的？', '你还记得我养的狗叫什么吗', '我之前跟你提过的那本书', '我跟你说过我在哪上班吧']) {
  assert.ok(asksAboutSomethingTold(text), text);
}
for (const text of ['我最近在学哪个软件？', '我多高来着？', '今天天气不错', '上次那家店不错，下次再去']) {
  assert.ok(!asksAboutSomethingTold(text), text);
}
const contribution = { influences: [], nodeIds: [], stopReason: 'empty' } as never;
const plain = buildNeuralPersonaChatInstruction('测试', contribution);
assert.doesNotMatch(plain, /没有找到/u);
const notFound = buildNeuralPersonaChatInstruction('测试', { ...(contribution as object), nothingRecalledForTold: true } as never);
assert.match(notFound, /记忆里没有找到.*不要顺着猜一个答案/u);

console.log('ask words smoke ok');
