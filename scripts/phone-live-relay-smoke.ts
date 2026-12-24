// 12-21, user on our phone app: replies showed twice, text came only when finished, tasks were slow.
import assert from 'node:assert/strict';
import { createPhoneLiveRelay, shortApprovalQuestion, streamingText } from '../src/phone-channel/phoneLiveRelay';
import { isPhoneOnlyTurn, noteReplyOrigin, noteReplyText, type PhoneTurn } from '../src/phone-channel/phoneTurn';
import { collectQqRelayOutgoing, createQqRelayState } from '../src/qq-bridge/qqBridgeRelay';
import { encodeWav } from '../src/voice/wavSpeechRate';
import type { ChatMessage } from '../src/types';

const turn: PhoneTurn = { alsoOnPc: false, channel: 'app', clientId: 'c1', live: true };
assert.equal(isPhoneOnlyTurn(turn), true);
assert.equal(isPhoneOnlyTurn({ ...turn, alsoOnPc: true }), false);
assert.equal(isPhoneOnlyTurn({ channel: 'app' }), false, 'an older app keeps the old behaviour');
assert.equal(isPhoneOnlyTurn({ channel: 'qq', live: true }), false);
assert.equal(isPhoneOnlyTurn(undefined), false, 'typed at the computer');

// Half-written text never shows markers or half a diagram.
assert.equal(streamingText('你好呀【情绪:害'), '你好呀');
assert.equal(streamingText('你好呀【情绪:害羞】，在'), '你好呀，在');
assert.equal(streamingText('看图\n```svg\n<svg'), '看图');
assert.equal(streamingText('**重点'), '重点');

const events: Array<{ data: Record<string, unknown>; event: string }> = [];
const finished = new Set<string>(); const finals: string[] = []; const stickers: string[] = [];
const relay = createPhoneLiveRelay({
  isFinished: (id) => finished.has(id), onFinalText: (m) => finals.push(m.id!),
  push: (event, data) => events.push({ data, event }), sendSticker: (id) => stickers.push(id),
});
const reply = (text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ chatMode: 'single', createdAt: 10, id: 'm1', petId: 'p', role: 'model', text, ...extra } as ChatMessage);
let now = 1000;
const flush = (messages: ChatMessage[], live = true) => { now += 250; relay.flush(messages, { allow: () => true, live, now, since: 1 }); };
const take = () => events.splice(0).map(({ data, event }) => [event, data.messageId ?? data.id, data.text ?? data.status]);

noteReplyOrigin('m1', turn); noteReplyText('m1', 'writing');
flush([reply('你好')]); flush([reply('你好')]); flush([reply('你好呀，今天')]);
now -= 200; flush([reply('你好呀，今天天气')]);
assert.deepEqual(take(), [['reply_stream', 'm1', '你好'], ['reply_stream', 'm1', '你好呀，今天']], 'same text and too soon: nothing');
noteReplyText('m1', 'done');
flush([reply('你好呀，今天天气好。')]); flush([reply('你好呀，今天天气好。')]);
assert.deepEqual(take(), [['reply', 'm1', '你好呀，今天天气好。']], 'final text at once, before stickers are chosen');
finished.add('m1');
const withSticker = [{ kind: 'text', text: '你好呀，今天天气好。' }, { assetId: 's1', expressionKind: 'image', kind: 'expression' }];
flush([reply('你好呀，今天天气好。', { content: withSticker } as unknown as Partial<ChatMessage>)]);
flush([reply('你好呀，今天天气好。', { content: withSticker } as unknown as Partial<ChatMessage>)]);
assert.deepEqual(take(), []); assert.deepEqual(stickers, ['s1'], 'sticker follows once'); assert.deepEqual(finals, ['m1'], 'spoken once');

// Cut off by a newer message.
noteReplyOrigin('m2', turn); noteReplyText('m2', 'writing');
flush([reply('我先', { id: 'm2' })]); noteReplyText('m2', 'stopped');
flush([reply('我先', { id: 'm2' })]); flush([reply('我先', { id: 'm2' })]);
assert.deepEqual(take(), [['reply_stream', 'm2', '我先'], ['reply', 'm2', '我先'], ['reply_end', 'm2', 'stopped']]);

// An app without ids: one finished reply, nothing half-written, nothing sent again.
noteReplyOrigin('m3', { channel: 'app' }); noteReplyText('m3', 'writing');
flush([reply('半', { id: 'm3' })], false); noteReplyText('m3', 'done'); flush([reply('半句完', { id: 'm3' })], false);
assert.deepEqual(take(), []); finished.add('m3'); flush([reply('半句完', { id: 'm3' })], false); flush([reply('半句完', { id: 'm3' })], false);
assert.deepEqual(take(), [['reply', 'm3', '半句完']]);

// A confirmation: one question, at once; the line read aloud at the computer is not sent as well.
const card = (pending: unknown, status = 'running', step = 'waiting') => reply('【任务记录】', { agentLoopRun: { goal: 'g', pendingApproval: pending, status, steps: [{ index: 1, key: 'k', status: step, text: '启动记事本' }] }, id: 'agent-task-1' } as unknown as Partial<ChatMessage>);
const ask = reply('启动记事本，可以吗？', { id: 'approval-ask-p-1' });
noteReplyOrigin('agent-task-1', turn);
flush([card({ detail: '', id: 'a1', title: '启动记事本' }), ask]); flush([card(null), ask]); flush([card(null, 'done', 'done'), ask]);
const questions = take();
assert.equal(questions.length, 1); assert.equal(questions[0][1], 'ask-a1'); assert.match(String(questions[0][2]), /^启动记事本，(?:可以吗|行吗|好不好)？（回“今天都好”/u);
assert.match(shortApprovalQuestion({ irreversible: true, title: '删除文件' }, true), /撤不回来/u);
assert.doesNotMatch(shortApprovalQuestion({ irreversible: true, title: '删除文件' }, true), /今天都好/u);

// Activity follows the task, and only changes are sent.
const act = () => events.splice(0).map(({ data }) => `${data.kind}:${data.label}`);
relay.flushActivity([], true); relay.flushActivity([], true);
relay.flushActivity([card(null, 'running', 'running')], true);
relay.flushActivity([card({ id: 'a2', title: '关闭窗口' }, 'needs-user')], true);
relay.flushActivity([card(null, 'done', 'done')], false);
assert.deepEqual(act(), ['thinking:', 'tool:启动记事本', 'waiting_approval:关闭窗口', 'idle:']);
noteReplyOrigin('agent-task-1', null); relay.flushActivity([card(null, 'running', 'running')], false);
assert.deepEqual(act(), [], 'a task asked for at the computer does not show on the phone');

// QQ and WeChat share the fix: the spoken question no longer arrives after the task.
const state = createQqRelayState(0);
assert.equal(collectQqRelayOutgoing([ask], state, false).length, 0);

const wav = new DataView(encodeWav([new Float32Array([0, 1, -1])], 32000));
assert.equal(wav.getUint32(24, true), 32000); assert.equal(wav.byteLength, 50); assert.equal(wav.getInt16(46, true), 32767);
console.log('phone-live-relay-smoke: ok');
