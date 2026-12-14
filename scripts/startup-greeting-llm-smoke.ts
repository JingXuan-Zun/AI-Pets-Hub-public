import { strict as assert } from 'node:assert';
import {
  createStartupGreetingPrompt,
  getStartupGreetingLlmResponse,
  startupGreetingSnapshot,
  parseStartupGreetingAnswer,
} from '../src/life-companion/startupGreetingLlm.ts';
import type { ChatMessage, PetConfig, PetPersonality } from '../src/types.ts';
import { shouldUseExternalWebSearch } from '../src/services/geminiWebSearchService.ts';

const personality: PetPersonality = {
  name: '小玲',
  traits: ['温柔'],
  greeting: '这段旧的固定问候不应被直接使用',
  systemInstruction: '自然陪伴用户。',
  chatAvatarUrl: '',
  beginDialogs: [],
  customErrorMessage: '',
  userMemory: '',
  chatHistoryMemory: '',
  knowledgeBase: '',
  webSearchEnabled: false,
  webLearningEnabled: false,
};
const settings = {} as PetConfig['settings'];
const history: ChatMessage[] = [{
  id: 'history-1',
  role: 'user',
  text: '昨天我们聊到要一起看星星。',
  chatMode: 'single',
  petId: 'primary',
  petName: personality.name,
}];

const prompt = createStartupGreetingPrompt(personality);
assert.match(prompt, /用户刚刚把你打开/u);
assert.match(prompt, /小玲/u);
assert.match(prompt, /全看你自己/u, 'greeting is her choice (12-12)');
assert.match(prompt, /不想说.*就不说/u);
assert.match(prompt, /选择：说话 \/ 不说/u);
assert.match(createStartupGreetingPrompt(personality, '你现在有点想他。'), /你现在有点想他。/u, 'her mood goes in');
assert.equal(
  shouldUseExternalWebSearch(prompt, 'allow'),
  true,
  'the generic search-intent heuristic recognizes this internal prompt, so startup requests must explicitly disable search',
);

let captured: {
  history: ChatMessage[];
  prompt: string;
  settings: PetConfig['settings'];
  browserSearchMode: string;
  signal: AbortSignal | null | undefined;
} | null = null;
const fakeRequest = async (
  requestHistory: ChatMessage[],
  requestPrompt: string,
  _requestPersonality: PetPersonality,
  requestSettings: PetConfig['settings'],
  browserSearchMode: 'allow' | 'block' | 'force',
  _attachments: never[],
  signal?: AbortSignal | null,
) => {
  captured = {
    history: requestHistory,
    prompt: requestPrompt,
    settings: requestSettings,
    browserSearchMode,
    signal,
  };
  return '  根据昨晚的星星，早上好呀！  ';
};

const response = await getStartupGreetingLlmResponse({
  history,
  personality,
  settings,
  request: fakeRequest,
});
assert.equal(response, '根据昨晚的星星，早上好呀！');
assert.deepEqual(captured?.history, history);
assert.equal(captured?.browserSearchMode, 'block');
assert.equal(captured?.prompt, prompt);
assert.notEqual(captured?.settings, settings);
assert.equal(captured?.settings.webSearchEnabled, false);
assert.equal(settings.webSearchEnabled, undefined, 'the caller settings must stay unchanged');

// 12-08: last night's talk ended at 01:05, the app opens at 14:02: the greeting is told the night is over.
{
  const night = new Date(2026, 11, 8, 1, 5).getTime();
  const afternoon = new Date(2026, 11, 8, 14, 2).getTime();
  let seen = '';
  await getStartupGreetingLlmResponse({
    appStartedAt: afternoon - 60_000,
    history: [{ ...history[0], createdAt: night - 60_000 }, { ...history[0], createdAt: night, id: 'history-2', role: 'model', text: '晚安～' }],
    now: afternoon,
    personality,
    request: async (_history, requestPrompt) => { seen = requestPrompt; return '下午好'; },
    settings,
  });
  assert.match(seen, /用户刚刚把你打开/u);
  assert.match(seen, /现在是今天 14:02（下午）/u);
  assert.match(seen, /上次说话时是深夜，现在已经是下午了/u);
  assert.match(seen, /桌宠关过、重新打开过/u);
}

await assert.rejects(
  getStartupGreetingLlmResponse({
    history,
    personality,
    settings,
    request: async () => '   ',
  }),
  /空文本/u,
);
await assert.rejects(
  getStartupGreetingLlmResponse({
    history,
    personality,
    settings,
    request: async () => {
      throw new Error('provider unavailable');
    },
  }),
  /provider unavailable/u,
);
assert.equal(history.some((message) => message.role === 'user' && message.text === prompt), false);
assert.equal(history.length, 1);

// 12-12: whether to greet is hers.
assert.equal(parseStartupGreetingAnswer('选择：说话\n内容：你回来啦～'), '你回来啦～');
assert.equal(parseStartupGreetingAnswer('选择：不说\n内容：'), null, 'she may stay quiet');
assert.equal(parseStartupGreetingAnswer('选择：说话\n内容：'), null, 'talk without words = quiet');
assert.equal(parseStartupGreetingAnswer('选择：自己的事\n内容：写日记'), null, 'anything else = quiet');
assert.equal(parseStartupGreetingAnswer('早上好呀，睡得好吗？'), '早上好呀，睡得好吗？', 'a plain greeting without the format still speaks');
assert.equal(await getStartupGreetingLlmResponse({ history, personality, settings, request: async () => '选择：不说\n内容：' }), null);

// 12-12: the greeting works from the chat as it started; the character the user writes to skips hers.
{
  const old = [
    { id: 'u1', petId: 'primary', role: 'user', text: '昨晚的话' },
    { id: 'm1', petId: 'primary', role: 'model', text: '晚安' },
  ] as ChatMessage[];
  const snap = startupGreetingSnapshot(old);
  assert.equal(snap.userSpokeTo(old, 'primary'), false, 'nothing new');
  assert.equal(snap.userSpokeTo([...old, { id: 'm2', petId: 'primary', role: 'model', text: '早呀' } as ChatMessage], 'primary'), false, 'her own greeting is not the user');
  const asked = [...old, { id: 'u2', petId: 'companion-pet-2', role: 'user', text: '这张图是什么？' } as ChatMessage];
  assert.equal(snap.userSpokeTo(asked, 'companion-pet-2'), true, 'the character the user wrote to skips her greeting');
  assert.equal(snap.userSpokeTo(asked, 'primary'), false, 'the others still greet');
  assert.equal(snap.messages.length, 2, 'history stays as it was at the start');
  assert.equal(snap.userSpokeTo(old.map((message) => ({ ...message })), 'primary'), false, 'same messages re-created by the store');
}

console.log('startup greeting llm smoke passed');
