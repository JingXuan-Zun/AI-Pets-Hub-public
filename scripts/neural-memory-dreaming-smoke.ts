import assert from 'node:assert/strict';
import { normalizeCharacterMemoryState } from '../src/character-memory/characterMemoryTypes';
import { appendNeuralMemoryProposals, listNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalConfig';
import {
  buildNeuralDreamPrompt,
  isVouchedMemory,
  NEURAL_DREAM_MAX_PROPOSALS,
  neuralDreamProposals,
  parseNeuralDreamOperations,
} from '../src/neural-memory/neuralMemoryDreaming';
import type { ChatMessage, PetConfig } from '../src/types';

const day = Date.UTC(2026, 11, 15, 2);
const notes = [
  { createdAt: day - 9e7, locked: false, nodeId: 'n-diet', text: '他在节食', topic: '健康' },
  { createdAt: day - 9e7, locked: true, nodeId: 'n-mango', text: '他对芒果过敏', topic: '健康' },
  { createdAt: day - 9e7, locked: false, nodeId: 'n-cat', text: '他喜欢猫' },
];
const messages = [
  { createdAt: day, id: 'u1', role: 'user', text: '我最近不节食了，想吃啥吃啥' },
  { createdAt: day + 1, id: 'p1', role: 'model', text: '那太好了，我给你做好吃的' },
  { createdAt: day + 2, id: 'u2', role: 'user', text: '对了你以后叫我夜航船吧' },
  { createdAt: day + 3, id: 'u3', role: 'user', text: '其实我是对菠萝过敏，不是芒果' },
] as ChatMessage[];
const userTexts = messages.filter((message) => message.role === 'user').map((message) => message.text);

// Who vouched for a memory: clicked 记住, said 还对 in the check-up, or a protected node.
assert.equal(isVouchedMemory({ events: [], mentions: 0, sourceBy: 'user' }), true);
assert.equal(isVouchedMemory({ events: [{ at: 1, kind: 'checked' }], mentions: 0 }), true);
assert.equal(isVouchedMemory({ events: [], mentions: 0 }, true), true);
assert.equal(isVouchedMemory({ events: [{ at: 1, kind: 'approved' }], mentions: 0, sourceBy: 'auto' }), false);
assert.equal(isVouchedMemory(undefined), false);

const output = JSON.stringify({
  add: [
    { quote: '叫我夜航船', text: '他让我叫他夜航船', topic: '称呼', type: 'relationship-influence' },
    { quote: '我住在上海', text: '他住在上海', type: 'experience' }, // not said: dropped
    { quote: '不节食了', text: '他喜欢猫', type: 'preference' }, // already known: dropped
    { quote: '叫我夜航船', text: '他有个小习惯', type: 'style-tendency' }, // a habit is a growth: becomes experience
  ],
  fix: [
    { id: 'n-diet', quote: '不节食了', text: '他不节食了' },
    { id: 'n-mango', quote: '对菠萝过敏', text: '他对菠萝过敏' }, // vouched for: not rewritten
    { id: 'n-missing', quote: '不节食了', text: 'x' },
    { id: 'n-cat', quote: '那太好了', text: '他不喜欢猫' }, // the character's words, not the user's
  ],
  unsure: ['他说是对菠萝过敏，和你认可过的“对芒果过敏”对不上'],
});
const operations = parseNeuralDreamOperations(output, notes, userTexts, NEURAL_DREAM_MAX_PROPOSALS);
assert.ok(operations);
assert.deepEqual(operations!.fix.map((entry) => entry.nodeId), ['n-diet']);
assert.deepEqual(operations!.add.map((entry) => entry.text), ['他让我叫他夜航船', '他有个小习惯']);
assert.equal(operations!.add[0].topic, '称呼');
assert.equal(operations!.add[1].type, 'experience');
assert.equal(operations!.unsure.length, 1);
assert.equal(parseNeuralDreamOperations('思考了很久……', notes, userTexts, 8), null);

// Room: rewrites first, then new ones, never more than the proposal list can hold.
const tight = parseNeuralDreamOperations(output, notes, userTexts, 2)!;
assert.equal(tight.fix.length + tight.add.length, 2);
assert.equal(tight.fix.length, 1);
assert.equal(parseNeuralDreamOperations(output, notes, userTexts, 0)!.add.length, 0);

// Proposals: the user's words as the source, the message they came from, main chat, a rewrite keeps the topic.
let sequence = 0;
const proposals = neuralDreamProposals({ createId: () => `p${++sequence}`, messages, notes, now: day, operations: operations!, roleId: 'companion-pet-2' });
assert.equal(proposals.length, 3);
const rewrite = proposals.find((proposal) => proposal.replacesNodeId)!;
assert.equal(rewrite.replacesNodeId, 'n-diet');
assert.equal(rewrite.replacesText, '他在节食');
assert.equal(rewrite.content, '他不节食了');
assert.equal(rewrite.topic, '健康');
assert.deepEqual(rewrite.sourceMessageIds, ['u1']);
assert.equal(rewrite.origin?.kind, 'user');
const fresh = proposals.find((proposal) => proposal.content === '他让我叫他夜航船')!;
assert.deepEqual(fresh.sourceMessageIds, ['u2']);
assert.equal(fresh.sourceExcerpt, '叫我夜航船');
assert.equal(fresh.type, 'relationship-influence');

// Filed like any other proposal: main chat (no session tag), and a declined one stays out.
const config = { neuralMemoryProposals: [], settings: {} } as unknown as PetConfig;
const filed = appendNeuralMemoryProposals(config, proposals);
const list = listNeuralMemoryProposals(filed, 'companion-pet-2');
assert.equal(list.length, 3);
assert.ok(list.every((proposal) => !proposal.sessionId));

// The prompt marks vouched memories and carries the topics and the room.
const prompt = buildNeuralDreamPrompt({ maxProposals: 5, messages, notes, now: day, roleName: '小玲', topics: ['健康', '游戏'] });
const payload = JSON.parse(prompt.payload);
assert.equal(payload.memories.find((entry: { id: string }) => entry.id === 'n-mango').locked, true);
assert.equal(payload.memories.find((entry: { id: string }) => entry.id === 'n-diet').locked, undefined);
assert.deepEqual(payload.knownTopics, ['健康', '游戏']);
assert.match(prompt.systemInstruction, /最多 5 条/u);
assert.doesNotMatch(prompt.systemInstruction, /style-tendency/u);

// The report keeps where the findings went.
const state = normalizeCharacterMemoryState({ dream: { coveredUntil: 1, lastAt: 1, reports: [{ added: ['a'], at: 1, fixed: [], from: 1, merged: [], messages: 3, unsure: [], until: 1, via: 'auto' }] } });
assert.equal(state.dream?.reports[0].via, 'auto');
assert.equal(normalizeCharacterMemoryState({ dream: { reports: [{ via: 'x' }] } }).dream?.reports[0].via, undefined);

console.log('neural-memory-dreaming smoke passed');
