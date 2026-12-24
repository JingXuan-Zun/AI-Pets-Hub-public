import assert from 'node:assert/strict';
import type { NeuralPersonaGraphSnapshot, NeuralPersonaNode } from '../src/character-graph/neural-persona';
import { placeMemoriesInTopics } from '../src/neural-memory/memoryTopics';
import {
  buildTopicPagePrompt,
  memoriesByTopic,
  parseTopicPage,
  prunedTopicPages,
  TOPIC_PAGE_MAX_CHARS,
  TOPIC_PAGE_MIN_MEMORIES,
  topicPagesDue,
  topicPagesForRecall,
  topicSourceHash,
  type TopicPages,
} from '../src/neural-memory/topicPages';
import { buildNeuralPersonaChatInstruction } from '../src/services/neuralPersonaChatContextAssembly';

// Topic pages (12-17): a short page per topic, written while dreaming, brought along in chat only
// next to memories of that topic that came up directly.

const role = 'primary';
const memory = (nodeId: string, text: string, createdAt: number): NeuralPersonaNode => ({
  activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt, currentActivation: 0, decayRate: 0.02,
  influenceSummary: text, nodeId, ownerRoleId: role, plasticity: 0.3, protected: false, schemaVersion: 1,
  scope: 'private', stability: 0.6, status: 'active', tags: [], type: 'experience', updatedAt: createdAt,
});
const base = {
  edges: [], graphVersion: 'neural-graph.r1', roleId: role,
  nodes: [
    memory('w1', '在公司做软件测试', 1), memory('w2', '转岗做产品经理了', 5), memory('w3', '每周一开周会', 2), memory('w4', '同事养了只橘猫叫大橙子', 3),
    memory('w5', '在副会话里说想跳槽', 4),
    memory('g1', '在玩星露谷物语', 1), memory('g2', '喜欢种田游戏', 2),
  ],
} as unknown as NeuralPersonaGraphSnapshot;
const graph = placeMemoriesInTopics(base, role, [
  ...['w1', 'w2', 'w3', 'w4', 'w5'].map((nodeId) => ({ nodeId, topic: '工作' })),
  { nodeId: 'g1', topic: '游戏' }, { nodeId: 'g2', topic: '游戏' },
], 10);
// w5 was learned in a side session: it stays out of pages, which every session sees.
const ledger = { w5: { events: [], mentions: 0, session: 'side-1' } } as never;

const groups = memoriesByTopic(graph, ledger);
assert.deepEqual(groups.get('工作')?.map((item) => item.nodeId), ['w1', 'w3', 'w4', 'w2'], 'main-session memories, oldest first');
assert.equal(groups.get('游戏')?.length, 2);

// Only topics with enough memories get a page; a page behind its memories is due again.
assert.equal(TOPIC_PAGE_MIN_MEMORIES, 4);
assert.deepEqual(topicPagesDue(groups, {}).map((item) => item.topic), ['工作'], 'small topics wait');
const fresh: TopicPages = { 工作: { from: ['w1'], sourceHash: topicSourceHash(groups.get('工作')!), text: '在公司做产品经理，之前做测试', topic: '工作', updatedAt: 1 } };
assert.deepEqual(topicPagesDue(groups, fresh), [], 'up to date: nothing to write');
const changed = memoriesByTopic(placeMemoriesInTopics(graph, role, [{ nodeId: 'g1', topic: '工作' }], 11), ledger);
assert.deepEqual(topicPagesDue(changed, fresh).map((item) => item.topic), ['工作'], 'a new memory in the topic makes its page due');
assert.deepEqual(Object.keys(prunedTopicPages(groups, { ...fresh, 旧主题: { ...fresh.工作, topic: '旧主题' } })), ['工作'], 'pages of gone topics go');

// The prompt: memories are data, oldest first, nothing made up.
const prompt = buildTopicPagePrompt({ memories: groups.get('工作')!, roleName: '测试角色', topic: '工作' });
assert.match(prompt.systemInstruction, /ONLY what the memories say/u);
assert.match(prompt.systemInstruction, /later one is current/u);
assert.deepEqual(JSON.parse(prompt.payload).memories.map((item: { id: string }) => item.id), ['w1', 'w3', 'w4', 'w2']);

// The model's answer.
const parsed = parseTopicPage('好的 {"page":"在公司做产品经理\\n 之前做测试 \\n","used":["w2","w1","zzz"]}', groups.get('工作')!);
assert.deepEqual(parsed, { text: '在公司做产品经理\n之前做测试', used: ['w2', 'w1'] }, 'trimmed lines, unknown ids dropped');
assert.equal(parseTopicPage('{"page":""}', groups.get('工作')!), null);
assert.equal(parseTopicPage('not json', groups.get('工作')!), null);
assert.equal(parseTopicPage(JSON.stringify({ page: '长'.repeat(500) }), groups.get('工作')!)?.text.length, TOPIC_PAGE_MAX_CHARS, 'capped');
assert.deepEqual(parseTopicPage('{"page":"x"}', groups.get('工作')!)?.used, ['w1', 'w3', 'w4', 'w2'], 'no list → all its memories');

// Recall: a page comes only for a topic of a directly recalled memory.
assert.deepEqual(topicPagesForRecall({ directNodeIds: ['w2'], graph, ledger, pages: fresh }), [{ behind: false, text: fresh.工作.text, topic: '工作' }]);
assert.deepEqual(topicPagesForRecall({ directNodeIds: ['g1'], graph, ledger, pages: fresh }), [], 'no page for that topic');
assert.deepEqual(topicPagesForRecall({ directNodeIds: [], graph, ledger, pages: fresh }), [], 'nothing recalled directly → no page');
const later = placeMemoriesInTopics(graph, role, [{ nodeId: 'g1', topic: '工作' }], 12);
assert.equal(topicPagesForRecall({ directNodeIds: ['w2'], graph: later, ledger, pages: fresh })[0].behind, true, 'a page older than its memories says so');

// In her instructions: next to the memories, the single memories win.
const contribution = {
  generatedAt: 1, influences: [{ nodeId: 'w2', reason: ['keyword'], summary: '转岗做产品经理了' }], requestId: 'r', roleId: role,
  tokenBudgetUsed: 0, topicPages: [{ behind: true, text: '在公司做产品经理，之前做测试', topic: '工作' }], turnId: 't', version: 1,
} as never;
const instruction = buildNeuralPersonaChatInstruction('测试角色', contribution);
assert.match(instruction, /以单条记忆为准/u);
assert.match(instruction, /【工作】（整理得早，之后又记了新的）\n在公司做产品经理/u);
assert.ok(instruction.indexOf('转岗做产品经理了') < instruction.indexOf('【工作】'), 'memories first, page after');
const plain = buildNeuralPersonaChatInstruction('测试角色', { ...(contribution as object), topicPages: undefined } as never);
assert.doesNotMatch(plain, /主题页/u, 'no pages → instructions unchanged');

console.log('topic-pages smoke passed');
