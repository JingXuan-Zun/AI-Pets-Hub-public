// Several sessions per character: create / switch / rename / delete / branch, new messages land in
// the open session, history and the chat window only see that session, old messages are main,
// and a phone turn stays in main.
import { strict as assert } from 'node:assert';

// The phone's session is kept in localStorage, which plain Node lacks.
const memoryStorage = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (key: string) => memoryStorage.get(key) ?? null,
  removeItem: (key: string) => memoryStorage.delete(key),
  setItem: (key: string, value: string) => memoryStorage.set(key, value),
};
import { applyChatSessionAction } from '../src/chat-sessions/chatSessionActions';
import { bindChatSessionConfig, currentChatSessionId, withChatSessionOverride } from '../src/chat-sessions/chatSessionRuntime';
import { createChatSession, MAIN_CHAT_SESSION_ID, readPetChatSessions, renameChatSession, wantsAutoTitle } from '../src/chat-sessions/chatSessions';
import { parseSessionTitle } from '../src/chat-sessions/sessionTitleSummary';
import { firstSessionExchange } from '../src/chat-sessions/useChatSessions';
import { desktopPetChatStore } from '../src/chatStore';
import { buildScopedChatHistory } from '../src/components/chat/chatScopedContextUtils';
import { filterConversationMessages } from '../src/components/chat/petChatConversationMessageUtils';
import { DEFAULT_CONFIG } from '../src/constants';
import { CHAT_SESSION_CAPABILITIES } from '../src/chat-sessions/chatSessionCapabilities';
import { phoneChatSessionFor, setPhoneChatSession } from '../src/phoneChatTarget';
import type { PetConfig } from '../src/types';

let config: PetConfig = { ...DEFAULT_CONFIG };
bindChatSessionConfig(() => config);
const io = { getConfig: () => config, updateConfig: (next: PetConfig) => { config = next; } };
const PET = 'primary';
const say = (role: 'user' | 'model', text: string, id: string) => desktopPetChatStore.addMessage({ chatMode: 'single', id, petId: PET, role, text });
const texts = () => buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', PET).map((message) => message.text);

// old history, no sessionId → main
desktopPetChatStore.addMessage({ chatMode: 'single', id: 'old-1', petId: PET, role: 'user', text: '以前的话' });
say('model', '主线回复一', 'm1');
assert.equal(currentChatSessionId(PET), MAIN_CHAT_SESSION_ID);
assert.deepEqual(texts(), ['以前的话', '主线回复一'], 'main sees old history');
assert.equal(desktopPetChatStore.getState().messages[0].sessionId, undefined, 'main stays untagged');

// a blank session: open, empty, new messages land in it
const blank = applyChatSessionAction({ op: 'create', petId: PET }, io)!;
assert.equal(currentChatSessionId(PET), blank);
assert.deepEqual(texts(), [], 'new session starts blank');
say('user', '支线的第一句', 'b1');
say('model', '支线回复', 'b2');
assert.deepEqual(texts(), ['支线的第一句', '支线回复']);
assert.deepEqual(filterConversationMessages(desktopPetChatStore.getState().messages, 'single', PET, blank).map((m) => m.text), ['支线的第一句', '支线回复'], 'window shows the session');

// back to main: the branch is not there
applyChatSessionAction({ op: 'switch', petId: PET, sessionId: MAIN_CHAT_SESSION_ID }, io);
assert.deepEqual(texts(), ['以前的话', '主线回复一'], 'main does not see the side session');

// a phone turn stays in main even when the PC has a side session open
applyChatSessionAction({ op: 'switch', petId: PET, sessionId: blank }, io);
await withChatSessionOverride(PET, MAIN_CHAT_SESSION_ID, async () => { say('user', '手机上说的', 'p1'); say('model', '回手机', 'p2'); });
assert.deepEqual(texts(), ['支线的第一句', '支线回复'], 'phone turn not in the open side session');
assert.deepEqual(buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', PET, MAIN_CHAT_SESSION_ID).map((m) => m.text), ['以前的话', '主线回复一', '手机上说的', '回手机'], 'phone turn went to main');

// branch from a main message: copies up to it, opens it, later messages go there only
applyChatSessionAction({ op: 'switch', petId: PET, sessionId: MAIN_CHAT_SESSION_ID }, io);
const fork = applyChatSessionAction({ messageId: 'm1', op: 'fork', petId: PET }, io)!;
assert.equal(currentChatSessionId(PET), fork);
assert.deepEqual(texts(), ['以前的话', '主线回复一'], 'branch carries the chat up to that message');
say('user', '换个方向聊', 'f1');
assert.deepEqual(texts(), ['以前的话', '主线回复一', '换个方向聊']);
assert.ok(!buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', PET, MAIN_CHAT_SESSION_ID).some((m) => m.text === '换个方向聊'), 'main untouched by the branch');
const forkMeta = readPetChatSessions(config, PET).sessions.find((s) => s.id === fork)!;
assert.deepEqual(forkMeta.forkedFrom, { messageId: 'm1', sessionId: MAIN_CHAT_SESSION_ID });

// rename, delete (messages go too, open session falls back to main), main cannot be deleted
applyChatSessionAction({ op: 'rename', petId: PET, sessionId: fork, title: '另一个结局' }, io);
assert.equal(readPetChatSessions(config, PET).sessions.find((s) => s.id === fork)?.title, '另一个结局');
applyChatSessionAction({ op: 'delete', petId: PET, sessionId: fork }, io);
assert.equal(currentChatSessionId(PET), MAIN_CHAT_SESSION_ID, 'deleting the open session goes back to main');
assert.ok(!desktopPetChatStore.getState().messages.some((m) => m.sessionId === fork), 'its messages are gone');
applyChatSessionAction({ op: 'delete', petId: PET, sessionId: MAIN_CHAT_SESSION_ID }, io);
assert.ok(desktopPetChatStore.getState().messages.some((m) => m.text === '以前的话'), 'main cannot be deleted');
assert.deepEqual(readPetChatSessions(config, PET).sessions.map((s) => s.id), [MAIN_CHAT_SESSION_ID, blank]);

// her tools: at the PC they change the window's session; on the phone only the phone's
const tools = Object.fromEntries(CHAT_SESSION_CAPABILITIES.map((cap) => [cap.id, cap]));
const ctx = { configRef: { get current() { return config; } }, onUpdateConfig: (next: PetConfig) => { config = next; }, petId: PET } as never;
const run = async (id: string, args: Record<string, unknown> = {}) => (await tools[id].run(ctx, args)) as { ok: boolean; text: string };
assert.ok((await run('chat.session_new', { title: '灯会计划' })).ok);
const lantern = readPetChatSessions(config, PET).activeId;
assert.equal(readPetChatSessions(config, PET).sessions.find((s) => s.id === lantern)?.title, '灯会计划', 'PC: new session opened');
assert.ok((await run('chat.session_switch', { which: '主会话' })).ok);
assert.equal(currentChatSessionId(PET), MAIN_CHAT_SESSION_ID, 'PC: back to main');
await withChatSessionOverride(PET, phoneChatSessionFor(config, PET), async () => {
  const created = await run('chat.session_new', { title: '手机上的支线' });
  assert.ok(created.ok && created.text.includes('手机'));
});
assert.equal(readPetChatSessions(config, PET).activeId, MAIN_CHAT_SESSION_ID, 'phone: PC window stays where it was');
const phoneSession = phoneChatSessionFor(config, PET);
assert.equal(readPetChatSessions(config, PET).sessions.find((s) => s.id === phoneSession)?.title, '手机上的支线', 'phone moved to the new session');
await withChatSessionOverride(PET, phoneSession, async () => {
  assert.ok((await run('chat.session_switch', { which: '灯会' })).ok);
});
assert.equal(phoneChatSessionFor(config, PET), lantern, 'phone switch by title words');
assert.equal(readPetChatSessions(config, PET).activeId, MAIN_CHAT_SESSION_ID, 'PC still untouched');
assert.ok(!(await run('chat.session_switch', { which: '不存在的' })).ok, 'unknown session is refused');
const listed = await run('chat.session_list');
assert.ok(listed.text.includes('电脑上开着') && listed.text.includes('手机上在这'), 'list marks PC and phone');
setPhoneChatSession(PET, MAIN_CHAT_SESSION_ID);

// another character is unaffected
assert.equal(currentChatSessionId('companion-pet-2'), MAIN_CHAT_SESSION_ID);
// Session names (12-12): default → first line (stand-in) → model summary; a name the user typed stays.
{
  let c: PetConfig = { ...DEFAULT_CONFIG };
  c = createChatSession(c, PET, { now: 1 }).config;
  const id = readPetChatSessions(c, PET).activeId;
  const meta = () => readPetChatSessions(c, PET).sessions.find((s) => s.id === id)!;
  assert.ok(wantsAutoTitle(meta()), 'default name is auto');
  c = renameChatSession(c, PET, id, '想去看灯会…', 'first-line');
  assert.ok(wantsAutoTitle(meta()), 'first-line stand-in can still become a summary');
  c = renameChatSession(c, PET, id, '周末灯会计划', 'summary');
  assert.equal(meta().title, '周末灯会计划');
  assert.ok(!wantsAutoTitle(meta()), 'summary is final');
  c = renameChatSession(c, PET, id, '我的名字');
  assert.equal(meta().titleSource, 'user', 'a rename from the user is marked');
  assert.ok(!wantsAutoTitle(meta()), 'user name never replaced');
  assert.ok(!wantsAutoTitle(readPetChatSessions(c, PET).sessions[0]), 'main keeps its name');

  assert.equal(parseSessionTitle('{"title":"“周末去看灯会。”"}'), '周末去看灯会');
  assert.equal(parseSessionTitle('思考中…没有 JSON'), null);
  assert.equal(parseSessionTitle('{"title":""}'), null);
  assert.equal(parseSessionTitle('{"title":"这是一个非常非常非常非常非常非常长的标题句子"}'), null, 'a sentence is not a title');

  const msgs = [
    { chatMode: 'single', id: `a~${id}~0`, petId: PET, role: 'user', sessionId: id, text: '复制来的旧话' },
    { chatMode: 'single', id: 'b', petId: PET, role: 'user', sessionId: id, text: '我们聊聊灯会' },
    { chatMode: 'single', id: 'c', petId: PET, role: 'model', sessionId: id, text: '好呀' },
  ] as unknown as Parameters<typeof firstSessionExchange>[0];
  const ex = firstSessionExchange(msgs, PET, id);
  assert.equal(ex?.user.text, '我们聊聊灯会', 'copied branch lines are skipped');
  assert.equal(ex?.reply?.text, '好呀');
  assert.equal(firstSessionExchange(msgs.slice(0, 2), PET, id)?.reply, null, 'no reply yet');
}
console.log('chat-sessions-smoke passed');
