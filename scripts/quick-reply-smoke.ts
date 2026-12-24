// Small talk skips the model's thinking, requests do not (2026-12-22, measured 1.7–2.2 s → 0.6–0.85 s).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mayAnswerQuickly, streamConversationWithTools } from '../src/agent/conversation/conversationToolStream';
import type { ConversationToolRuntime } from '../src/agent/conversation/conversationTools';
import type { ConversationToolTurn } from '../src/agent/conversation/conversationToolTypes';
import { noteQuickReplyRefusal, quickReplyParams } from '../src/services/quickReplyThinking';
import { DEFAULT_LIFE_COMPANION_SETTINGS } from '../src/life-companion/lifeCompanionSettings';
import type { PetConfig } from '../src/types';

for (const text of ['今天心情不错', '你说猫为什么怕水', '你觉得散步适合什么时候去', '哈哈哈', '在吗', '我想你了', '刚跑完步好累', '好累啊今天', '你的声音真好听',
  '周末想在家休息，你怎么看', '今天有点累，陪我说两句话吧', '刚在路上看到一只橘猫', '早安', '你会不会画画呀', '这个颜色真好看']) {
  assert.equal(mayAnswerQuickly(text), true, `small talk: ${text}`);
}
for (const text of ['打开记事本', '把音量调小一点', '以后回复短一点', '声音小点', '字大一点', '说话慢一点', '明天八点提醒我开会', '帮我搜一下新闻',
  '来点音乐', '放首歌听听', '别乱跑了', '有点暗', '换个人来聊', '你过来一点', '太吵了安静会儿', '记住我下周三要去看牙医', '明早七点叫我', '我想听歌', '好无聊，放个视频看看',
  '好', '好啊', '好的，你弄吧', '可以', '去吧', '嗯嗯，开始吧', '行，就这样', '继续', '那你试试', '要', '第二个吧', '', undefined]) {
  assert.equal(mayAnswerQuickly(text), false, `may be a request: ${text}`);
}
// The past, facts about the user, and things to look up: thinking makes her check first.
for (const text of ['我妹妹叫什么名字来着？', '我房租什么时候交？', '你还记得我对什么过敏吗', '你上次答应我的事呢', '昨天我们聊到哪了', '我多高来着？',
  '今天天气怎么样', '你知道最近有什么新闻吗', '现在几点了', '猫为什么怕水', '你之前说过喜欢雪', '今天外面冷不冷']) {
  assert.equal(mayAnswerQuickly(text), false, `needs looking up: ${text}`);
}
const cases = JSON.parse(readFileSync(new URL('./benchmark/memory-cases-50.json', import.meta.url), 'utf8')).cases as Array<{ ask: string }>;
assert.deepEqual(cases.filter((item) => mayAnswerQuickly(item.ask)).map((item) => item.ask), [], 'no memory question is answered without thinking');
// Long input must not make the pattern slow.
const started = performance.now();
mayAnswerQuickly('好啊'.repeat(5000) + '？');
assert.ok(performance.now() - started < 200);

const settings = { chatQuickReplyEnabled: true, customApiUrl: 'https://one.example/v1', customModelName: 'm' };
const off = { thinking: { type: 'disabled' } };
assert.deepEqual(quickReplyParams(true, settings, { temperature: 1 }), off);
assert.deepEqual(quickReplyParams(false, settings, {}), {}, 'requests think');
assert.deepEqual(quickReplyParams(undefined, settings, {}), {}, 'other model calls are untouched');
assert.deepEqual(quickReplyParams(true, { ...settings, chatQuickReplyEnabled: undefined }, {}), off, 'on by default');
assert.deepEqual(quickReplyParams(true, { ...settings, chatQuickReplyEnabled: false }, {}), {}, 'switched off');
assert.deepEqual(quickReplyParams(true, settings, { reasoning_effort: 'high' }), {}, 'the user’s own thinking setting wins');
assert.equal(noteQuickReplyRefusal(401, off, settings), false, 'a bad key is not a refusal');
assert.equal(noteQuickReplyRefusal(429, off, settings), false);
assert.equal(noteQuickReplyRefusal(400, {}, settings), false, 'the field was not sent, so it is not the cause');
assert.deepEqual(quickReplyParams(true, settings, {}), off, 'still used after those');
assert.equal(noteQuickReplyRefusal(400, off, settings), true);
assert.deepEqual(quickReplyParams(true, settings, {}), {}, 'not sent again to a provider that refused it');
assert.deepEqual(quickReplyParams(true, { ...settings, customModelName: 'other' }, {}), off, 'other models are not affected');

const config = { autoMovementEnabled: true, companionPets: [], currentAction: 'IDLE', modelType: '2d', modelUrl: '', personality: { name: '小桃' }, pointerLookEnabled: true, position: { x: 0, y: 0 }, scale: 1, stats: {}, settings: { lifeCompanion: { ...DEFAULT_LIFE_COMPANION_SETTINGS }, sharedUserMemory: [] } } as unknown as PetConfig;
async function rounds(request: string, replies: Array<{ call?: string; text: string }>) {
  const quick: boolean[] = [];
  const runtime = { configRef: { current: config }, onUpdateConfig: () => undefined, petId: 'primary', request, requestApproval: async () => false } as unknown as ConversationToolRuntime;
  const stream = streamConversationWithTools({ runtime, requestRound: async (turn: ConversationToolTurn) => {
    const reply = replies[quick.length] ?? { text: '不用' };
    quick.push(turn.quick === true);
    if (reply.call) turn.sink.toolCalls.push({ arguments: '{}', id: `c${quick.length}`, name: reply.call });
    return (async function* () { yield reply.text; })();
  } });
  for await (const chunk of stream) void chunk;
  return quick;
}
assert.deepEqual(await rounds('今天心情不错', [{ text: '真好呀' }]), [true]);
assert.deepEqual(await rounds('把音量调小一点', [{ text: '嗯' }]), [false]);
assert.deepEqual(await rounds('今天外面有点吵', [{ text: '帮你关上了' }]), [true, false], 'claims a deed without a tool: the second look thinks');
assert.deepEqual(await rounds('今天外面有点吵', [{ call: 'no_such_tool', text: '' }, { text: '嗯' }]), [true, false], 'after a tool she thinks');
// 12-24 (user: the model bill): small background decisions are asked without thinking, whatever the
// chat switch says, and what repeats comes first so the provider bills it at the cached price.
{
  const { quickBackgroundParams } = await import('../src/services/quickReplyThinking');
  const settings = { customApiUrl: 'https://background.test/v1', customModelName: 'm' };
  assert.deepEqual(quickBackgroundParams(true, settings, {}), { thinking: { type: 'disabled' } });
  assert.deepEqual(quickBackgroundParams(undefined, settings, {}), {}, 'memory work keeps thinking');
  assert.deepEqual(quickBackgroundParams(true, settings, { reasoning_effort: 'high' }), {}, 'the user\'s own setting wins');
  const { createCharacterAnimationSemanticResolverInput } = await import('../src/components/chat/characterAnimationSemanticResolver');
  const ask = (userInput: string) => createCharacterAnimationSemanticResolverInput({ bindings: [], userInput });
  assert.ok(ask('你好').indexOf('Full action semantic index:') < ask('你好').indexOf('User message:'), 'the library before the message');
  const { buildCognitionUpdatePrompt } = await import('../src/character-cognition/characterCognitionModel');
  const payload = buildCognitionUpdatePrompt({ current: { baseline: { rules: [] }, concerns: [], mood: {} } as never, dialogue: [], name: 'A', otherNames: [], persona: 'P' }).payload;
  assert.match(payload, /^\{"character":"A","persona":"P"/u, 'her persona before what changes');
}

console.log('quick reply smoke ok');
