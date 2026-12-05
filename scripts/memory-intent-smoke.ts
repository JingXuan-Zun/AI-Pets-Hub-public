// Audit 12-01 item 11 (2026-12-03): one judgement of "remember / forget" for every memory kind.
import assert from 'node:assert/strict';
import { classifyMemoryIntent } from '../src/character-memory/memoryIntent';
import { isExplicitMemoryRequest } from '../src/character-memory/autoMemoryExtraction';
import { isSharedRememberRequest } from '../src/character-memory/sharedUserMemory';
import { isExplicitRememberRequest } from '../src/neural-memory/neuralMemoryProposalTrigger';

const cases: Array<[string, 'remember' | 'forget' | null]> = [
  ['记住，我不吃辣椒', 'remember'],
  ['别忘了周五交报告', 'remember'],
  ['记一下明天开会', 'remember'],
  ['记得提醒我带伞', 'remember'],
  ['你们都知道一下，我下月搬家', 'remember'],
  ['告诉大家我换工作了', 'remember'],
  ['把那件事忘了吧', 'forget'],
  ['别记这个', 'forget'],
  ['你还记得吗？上次那家店', null],
  ['记得不，我们去过海边', null],
  ['今天好累', null],
];
for (const [text, want] of cases) assert.equal(classifyMemoryIntent(text), want, text);

// All three memory kinds use it: forgetting starts a check right away in knowledge-memory mode too,
// and "你们都知道一下" reaches the memory every character shares.
assert.equal(isExplicitRememberRequest('把那件事忘了吧'), true, 'knowledge-memory mode: forget checks at once');
assert.equal(isExplicitMemoryRequest('把那件事忘了吧'), true);
assert.equal(isSharedRememberRequest('你们都知道一下，我下月搬家'), true, 'shared memory: told to everyone');
assert.equal(isSharedRememberRequest('把那件事忘了吧'), false, 'forgetting never adds a shared memory');
assert.equal(isExplicitRememberRequest('你还记得吗？'), false, 'a question is not a request');
console.log('memory intent smoke ok');
