import assert from 'node:assert/strict';
import { beginDelegatedScope, delegatedScopeFields, findMentionedSlotId, resolveDelegatedSlotId } from '../src/components/chat/runController/chatDelegation';
import { delegationJudgePrompt, parseDelegationJudgement } from '../src/components/chat/runController/chatDelegationJudge';

// "Chat with one character, let another do the work": only explicit hand-offs count.
const slots = [
  { id: 'primary', personality: { name: '铃音' } },
  { id: 'companion-pet-2', personality: { name: '小玲', wakeWords: '玲玲' } },
  { id: 'companion-pet-3', personality: { name: '星灯' } },
];
assert.equal(resolveDelegatedSlotId('让小玲去把文件夹挪到副屏', slots, 'primary'), 'companion-pet-2');
assert.equal(resolveDelegatedSlotId('叫星灯帮我整理一下桌面', slots, 'primary'), 'companion-pet-3');
assert.equal(resolveDelegatedSlotId('小玲，帮我打开记事本', slots, 'primary'), 'companion-pet-2');
assert.equal(resolveDelegatedSlotId('麻烦玲玲看看下载文件夹', slots, 'primary'), 'companion-pet-2', 'wake words count as names');
assert.equal(resolveDelegatedSlotId('你觉得小玲怎么样', slots, 'primary'), null, 'only mentioning a name is not a hand-off');
assert.equal(resolveDelegatedSlotId('帮我把文件夹挪到副屏', slots, 'primary'), null);
assert.equal(resolveDelegatedSlotId('让铃音去做', slots, 'primary'), null, 'the character being chatted with is not a helper');

// Audit item 13 (12-03): naming another character is only a candidate; a short model judgement
// decides, so "我让小玲生气了" stays with the chatting character and "这事小玲比较拿手，给她做吧" goes to her.
assert.equal(findMentionedSlotId('这事小玲比较拿手，给她做吧', slots, 'primary'), 'companion-pet-2', 'missed by the words, still a candidate');
assert.equal(findMentionedSlotId('我让小玲生气了', slots, 'primary'), 'companion-pet-2', 'a candidate the judgement turns down');
assert.equal(findMentionedSlotId('帮我把文件夹挪到副屏', slots, 'primary'), null, 'no other name: no judgement call at all');
assert.equal(findMentionedSlotId('铃音你好', slots, 'primary'), null, 'the chatting character is never a candidate');
assert.deepEqual(['是', '否', '不是，只是提到她', '<think>想想</think>是', '嗯…'].map(parseDelegationJudgement), [true, false, false, true, null]);
assert.match(delegationJudgePrompt('请小玲吃饭好不好', '小玲', '铃音').systemInstruction, /请她吃饭.*都不算/u, 'the judge knows mere mentions do not count');

// While the hand-off runs, the helper's messages belong to the chatting character's conversation.
assert.deepEqual(delegatedScopeFields('companion-pet-2'), {});
const end = beginDelegatedScope('companion-pet-2', 'primary');
assert.deepEqual(delegatedScopeFields('companion-pet-2'), { scopePetId: 'primary' });
assert.deepEqual(delegatedScopeFields('companion-pet-3'), {});
end();
assert.deepEqual(delegatedScopeFields('companion-pet-2'), {});
console.log('chat delegation smoke ok');
