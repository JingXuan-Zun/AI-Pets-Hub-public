// 12-01 (learned from Lingshu): contradictions rewrite the old memory, a growth whose evidence is
// gone is flagged, and recall says how each memory came up.
import assert from 'node:assert/strict';
import {
  createNeuralPersonaGraphRepository,
  createNeuralPersonaNodeCommandService,
  DEFAULT_NEURAL_PERSONA_CONFIG,
  type NeuralPersonaAtomicStorage,
} from '../src/character-graph/neural-persona';
import { growthDiary } from '../src/components/settings/memory-notes/personaNode';
import { GROWTH_TAG } from '../src/character-growth/growthRules';
import { findConflictingMemory, findMemoryConflict } from '../src/neural-memory/memoryConflict';
import { markMemoryConflicts } from '../src/neural-memory/memoryConflictProposal';
import { normalizeNeuralMemoryProposals, type NeuralMemoryProposal } from '../src/neural-memory/neuralMemoryProposalTypes';
import { stageNeuralMemoryProposal } from '../src/neural-memory/neuralMemoryStaging';
import { describeInfluenceSource } from '../src/services/neuralPersonaChatContextAssembly';

// A. The detector: changes are caught, rewording and different matters are not.
const conflicts: Array<[string, string, string]> = [
  ['他不喝咖啡了', '他爱喝咖啡', 'negation'], ['他对青霉素不过敏', '他对青霉素过敏', 'negation'], ['他明天不加班', '他明天要加班', 'negation'],
  ['他每天早上7点起床', '他每天早上6点起床', 'number'], ['他有两只猫', '他有一只猫', 'number'],
  ['他停止健身了', '他开始健身了', 'antonym'], ['他讨厌晴天', '他喜欢晴天', 'antonym'],
];
for (const [fresh, old, kind] of conflicts) assert.equal(findMemoryConflict(fresh, old)?.kind, kind, `${fresh} vs ${old}`);
const fine: Array<[string, string]> = [
  ['他喜欢喝冰美式', '他爱喝冰美式咖啡'], ['他最近非常忙', '他最近忙'], ['他不喜欢猫', '他喜欢狗'],
  ['他周五要去开会', '他养了一只猫'], ['他不过是开玩笑', '他是开玩笑'], ['他爱喝咖啡', '他爱喝咖啡'],
];
for (const [fresh, old] of fine) assert.equal(findMemoryConflict(fresh, old), null, `${fresh} vs ${old} is not a contradiction`);
assert.equal(findConflictingMemory('他不喝咖啡了', [{ nodeId: 'cat', text: '他养了一只猫' }, { nodeId: 'coffee', text: '他爱喝咖啡' }])?.memory.nodeId, 'coffee');

// The proposal becomes "rewrite that one"; shared and growth proposals are left alone.
const base = (id: string, content: string): NeuralMemoryProposal => ({ content, createdAt: 1, id, reason: '', roleId: 'pet-1', sourceExcerpt: '', sourceMessageIds: [], topic: '饮食', type: 'preference' });
const [marked, untouched] = markMemoryConflicts([base('p1', '他不喝咖啡了'), base('p2', '他周五要开会')], [{ nodeId: 'coffee', text: '他爱喝咖啡' }]);
assert.equal(marked.replacesNodeId, 'coffee');
assert.equal(marked.replacesText, '他爱喝咖啡');
assert.match(marked.reason, /和以前记的不一样/u);
assert.equal(untouched.replacesNodeId, undefined);
assert.equal(markMemoryConflicts([{ ...base('p3', '他不喝咖啡了'), scope: 'shared' }], [{ nodeId: 'coffee', text: '他爱喝咖啡' }])[0].replacesNodeId, undefined);

// Through the config, topic and the rewrite target survive (the topic used to be dropped here).
const [kept] = normalizeNeuralMemoryProposals([marked]);
assert.equal(kept.topic, '饮食', 'topic kept through the config');
assert.equal(kept.replacesNodeId, 'coffee');

// Approving rewrites the old memory in place: same id, new words, no second memory.
const store = new Map<string, string>();
const storage: NeuralPersonaAtomicStorage = {
  compareAndSwap: async (roleId, expected, next) => { if ((store.get(roleId) ?? null) !== expected) return false; store.set(roleId, next); return true; },
  read: async (roleId) => store.get(roleId) ?? null,
};
const repository = createNeuralPersonaGraphRepository({ config: DEFAULT_NEURAL_PERSONA_CONFIG, now: () => 10, storage });
const nodes = createNeuralPersonaNodeCommandService({ now: () => 10, repository });
await nodes.initializeGraph({ commandId: 'init', roleId: 'pet-1' });
let revision = (await repository.load('pet-1') as { record: { revision: number } }).record.revision;
await nodes.createNode({ commandId: 'c', expectedRevision: revision, node: { baseWeight: 0.6, confidence: 0.8, decayRate: 0.02, influenceSummary: '他爱喝咖啡', nodeId: 'coffee', plasticity: 0.3, protected: false, scope: 'private', stability: 0.6, status: 'active', tags: [], type: 'preference' }, roleId: 'pet-1' });
const result = await stageNeuralMemoryProposal(kept, '他不喝咖啡了', repository);
assert.equal(result.status, 'ok');
const after = (await repository.load('pet-1') as { record: { graph: { nodes: Array<{ nodeId: string; influenceSummary: string; status: string }> } } }).record.graph;
const memories = after.nodes.filter((node) => node.status !== 'deleted' && !node.nodeId.startsWith('cognitive') && node.nodeId !== 'persona-anchor:pet-1');
assert.equal(memories.filter((node) => /咖啡/u.test(node.influenceSummary)).length, 1, 'one coffee memory, not two opposite ones');
assert.equal(after.nodes.find((node) => node.nodeId === 'coffee')?.influenceSummary, '他不喝咖啡了');

// B. A growth whose supporting memories are all gone shows evidenceCount 0 (flagged in the diary).
revision = (await repository.load('pet-1') as { record: { revision: number } }).record.revision;
await nodes.createNode({ commandId: 'g', expectedRevision: revision, node: { baseWeight: 0.5, confidence: 0.8, decayRate: 0.01, influenceSummary: '我好像开始喜欢喝茶了', nodeId: 'growth-1', plasticity: 0.2, protected: false, scope: 'private', stability: 0.8, status: 'active', tags: [GROWTH_TAG], type: 'preference' }, roleId: 'pet-1' });
const diary = growthDiary((await repository.load('pet-1') as { record: { graph: Parameters<typeof growthDiary>[0] } }).record.graph);
const entry = diary.find((item) => item.nodeId === 'growth-1');
assert.ok(entry, 'the growth is in the diary');
assert.equal(entry!.evidenceCount, 0, 'no supporting memory left → flagged');

// C. How a memory came up, in plain words.
assert.equal(describeInfluenceSource(['keyword-match']), '和这句话直接相关');
assert.equal(describeInfluenceSource(['propagated:associated-with', 'depth:1']), '由相关的记忆联想到');
assert.equal(describeInfluenceSource(['warm']), '刚才聊到过、还记着');
assert.equal(describeInfluenceSource(['tag-match', 'warm']), '和这句话直接相关');
console.log('memory truth smoke ok');
