import assert from 'node:assert/strict';
import { DEFAULT_NEURAL_PERSONA_CONFIG, validateNeuralPersonaGraph, type NeuralPersonaGraphSnapshot, type NeuralPersonaNode } from '../src/character-graph/neural-persona';
import { groupMemoryNotes } from '../src/components/settings/memory-notes/neuralMemoryNotes';
import { listMemoryTopics, removeMemories, memoryTopicNodeId, memoryTopicOf, normalizeMemoryTopic, parseTopicTidy, placeMemoriesInTopics, ungroupedMemories } from '../src/neural-memory/memoryTopics';
import { parseNeuralMemoryJudgement } from '../src/neural-memory/neuralMemoryProposalJudge';

const role = 'primary';
const memory = (nodeId: string, type: NeuralPersonaNode['type'] = 'preference'): NeuralPersonaNode => ({
  activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: 1, currentActivation: 0, decayRate: 0.02,
  influenceSummary: `记忆 ${nodeId}`, nodeId, ownerRoleId: role, plasticity: 0.3, protected: false, schemaVersion: 1,
  scope: 'private', stability: 0.6, status: 'active', tags: [], type, updatedAt: 1,
});
const graph: NeuralPersonaGraphSnapshot = { edges: [], graphVersion: 'neural-graph.r1', nodes: [memory('a'), memory('b'), memory('c', 'experience')], roleId: role } as unknown as NeuralPersonaGraphSnapshot;

assert.equal(normalizeMemoryTopic(' 家 人！'), '家人');
assert.equal(normalizeMemoryTopic('其他'), '', '其他 / 未分组 are not topics');
assert.equal(normalizeMemoryTopic('一个特别特别长的主题名字'), '一个特别特别长的');

const placed = placeMemoriesInTopics(graph, role, [{ nodeId: 'a', topic: '饮食' }, { nodeId: 'b', topic: '饮食' }, { nodeId: 'c', topic: '游戏' }], 5);
assert.equal(memoryTopicOf(placed, placed.nodes.find((node) => node.nodeId === 'a')!), '饮食');
assert.deepEqual(listMemoryTopics(placed), ['饮食', '游戏'], 'most used first');
assert.equal(placed.nodes.filter((node) => node.type === 'cognitive-topic').length, 2);
assert.equal(placed.edges.filter((edge) => edge.relationType === 'contains').length, 3);
assert.equal(validateNeuralPersonaGraph(placed, DEFAULT_NEURAL_PERSONA_CONFIG).valid, true, 'the graph stays valid');
assert.equal(ungroupedMemories(placed).length, 0);

// Moving one out of its topic; an emptied topic disappears.
const moved = placeMemoriesInTopics(placed, role, [{ nodeId: 'c', topic: '' }], 6);
assert.equal(memoryTopicOf(moved, moved.nodes.find((node) => node.nodeId === 'c')!), '');
assert.equal(moved.nodes.some((node) => node.nodeId === memoryTopicNodeId(role, 'experience', '游戏')), false, 'empty topic removed');
assert.equal(moved.edges.filter((edge) => edge.relationType === 'contains').length, 2);
assert.equal(placeMemoriesInTopics(moved, role, [{ nodeId: 'a', topic: '饮食' }], 7), moved, 'no change → same graph');

// The list groups by topic, 未分组 last.
const groups = groupMemoryNotes(moved.nodes.filter((node) => node.type !== 'cognitive-topic'), '', (node) => memoryTopicOf(moved, node));
assert.deepEqual(groups.map((group) => [group.label, group.notes.length]), [['饮食', 2], ['未分组', 1]]);

// The model's answers.
assert.deepEqual(parseTopicTidy('好的 {"topics":{"a":"家人","x":"多余","b":"！"}}', ['a', 'b']), [{ nodeId: 'a', topic: '家人' }]);
const judged = parseNeuralMemoryJudgement('{"proposals":[{"content":"他不吃辣椒","type":"preference","topic":"饮食","sourceIndexes":[0]}]}', {
  knownMemories: [], messages: [{ id: 'm1', role: 'user', text: '我不吃辣椒' }] as never, roleId: role, roleName: '她',
}, { createId: () => 'p1', now: 1 });
assert.equal(judged[0].topic, '饮食');
// Multi-select delete: memories, their edges, and topics left empty go in one change.
const linked = { ...placed, edges: [...placed.edges, { ...placed.edges[0], edgeId: 'a-b', relationType: 'associated-with', sourceNodeId: 'a', targetNodeId: 'b' }] } as NeuralPersonaGraphSnapshot;
const trimmed = removeMemories(linked, ['a', 'b', 'nope', memoryTopicNodeId(role, 'experience', '游戏')]);
assert.deepEqual(trimmed.nodes.map((node) => node.nodeId).sort(), ['c', memoryTopicNodeId(role, 'experience', '游戏')].sort(), 'a, b and their emptied topic gone; topic nodes are not deleted directly');
assert.equal(trimmed.edges.some((edge) => edge.sourceNodeId === 'a' || edge.targetNodeId === 'b'), false);
assert.equal(validateNeuralPersonaGraph(trimmed, DEFAULT_NEURAL_PERSONA_CONFIG).valid, true);
assert.equal(removeMemories(linked, []), linked);
console.log('memory topics smoke ok');
