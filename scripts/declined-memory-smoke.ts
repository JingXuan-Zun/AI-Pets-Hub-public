import assert from 'node:assert/strict';
import { appendNeuralMemoryProposals, declineNeuralMemoryProposal, isDeclinedMemory, listDeclinedMemoryProposals, listNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalConfig';
import { buildNeuralMemoryJudgementPrompt, parseNeuralMemoryJudgement } from '../src/neural-memory/neuralMemoryProposalJudge';
import type { NeuralMemoryProposal } from '../src/neural-memory/neuralMemoryProposalTypes';
import type { PetConfig } from '../src/types';

const day = 86_400_000;
const now = Date.UTC(2026, 11, 1);
const proposal = (id: string, content: string, roleId = 'primary'): NeuralMemoryProposal => ({ content, createdAt: now, id, reason: '', roleId, sourceExcerpt: '', sourceMessageIds: [], type: 'preference' });
let config = { neuralMemoryProposals: [proposal('p1', '他喜欢喝冰美式'), proposal('p2', '他养了一只猫')] } as unknown as PetConfig;

// Saying no removes it and remembers it.
config = declineNeuralMemoryProposal(config, proposal('p1', '他喜欢喝冰美式'), now);
assert.deepEqual(listNeuralMemoryProposals(config).map((item) => item.id), ['p2']);
assert.equal(listDeclinedMemoryProposals(config, 'primary', now).length, 1);
assert.equal(isDeclinedMemory(config, 'primary', ' 他喜欢喝冰美式 。', now), true, 'matched by normalized text');
assert.equal(isDeclinedMemory(config, 'companion-pet-2', '他喜欢喝冰美式', now), false, 'per character');

// The same thing proposed again is dropped; other things still come in.
const again = appendNeuralMemoryProposals(config, [proposal('p3', '他喜欢喝冰美式'), proposal('p4', '他周五要开会')]);
assert.deepEqual(listNeuralMemoryProposals(again).map((item) => item.id).sort(), ['p2', 'p4']);

// The judge sees them and its answer is filtered too.
const input = { declinedMemories: ['他喜欢喝冰美式'], knownMemories: [], messages: [{ id: 'm1', role: 'user', text: '我爱喝冰美式' }] as never, roleId: 'primary', roleName: '她' };
assert.match(buildNeuralMemoryJudgementPrompt(input).payload, /declinedMemories/u);
assert.match(buildNeuralMemoryJudgementPrompt(input).systemInstruction, /declined/u);
assert.equal(parseNeuralMemoryJudgement('{"proposals":[{"content":"他喜欢喝冰美式","type":"preference"}]}', input, { createId: () => 'x', now }).length, 0);

// Kept 90 days, at most 60 per character, no duplicates.
assert.equal(listDeclinedMemoryProposals(config, 'primary', now + 91 * day).length, 0, 'forgotten after 90 days');
let many = config;
for (let i = 0; i < 70; i += 1) many = declineNeuralMemoryProposal(many, proposal(`d${i}`, `第 ${i} 件事`), now + i);
assert.equal(listDeclinedMemoryProposals(many, 'primary', now + 100).length, 60);
const twice = declineNeuralMemoryProposal(config, proposal('p9', '他喜欢喝冰美式'), now + 5);
assert.equal(listDeclinedMemoryProposals(twice, 'primary', now + 5).length, 1, 'declining the same again does not duplicate');
console.log('declined memory smoke ok');
