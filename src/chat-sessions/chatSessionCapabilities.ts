// Sessions by asking her ("新开一个会话""切到看灯会那个""回主会话""有哪些会话"). From the phone this
// moves only the phone's conversation; at the PC it changes the session the chat window shows.
import type { PlatformCapability, PlatformCapabilityContext } from '../platform-capabilities/platformCapabilityTypes';
import { phoneChatSessionFor, setPhoneChatSession } from '../phoneChatTarget';
import { currentChatSessionId, isPhoneSessionTurn } from './chatSessionRuntime';
import { createChatSession, MAIN_CHAT_SESSION_ID, readPetChatSessions, switchChatSession } from './chatSessions';

const GROUP = '会话';

function petOf(context: PlatformCapabilityContext) {
  return context.petId ?? null;
}

/** A session by what the user called it: 主/主会话/main, or words of its title. */
export function findChatSession(sessions: Array<{ id: string; title: string }>, which: string) {
  const wanted = which.replace(/[\s“”"'「」『』]+/gu, '').replace(/(?:会话|对话|那个|那条|支线)$/u, '');
  if (!wanted || /^(?:主|主线|主会话|main)$/iu.test(wanted)) return sessions.find((session) => session.id === MAIN_CHAT_SESSION_ID) ?? null;
  return sessions.find((session) => session.title === wanted)
    ?? sessions.find((session) => session.title.includes(wanted) || wanted.includes(session.title.replace(/…$/u, '')))
    ?? null;
}

const list: PlatformCapability = {
  args: [],
  description: 'List the conversations (sessions) the user has with you: the main one and side ones, and which is open.',
  describe: () => '看看有哪些会话',
  group: GROUP,
  id: 'chat.session_list',
  risk: 'read',
  run: (context) => {
    const petId = petOf(context);
    if (!petId) return { ok: false, text: '现在不是私聊，没有会话可看。' };
    const config = context.configRef.current;
    const { activeId, sessions } = readPetChatSessions(config, petId);
    const phone = phoneChatSessionFor(config, petId);
    const lines = sessions.map((session) => {
      const marks = [session.id === activeId ? '电脑上开着' : '', session.id === phone ? '手机上在这' : ''].filter(Boolean).join('、');
      return `- ${session.title}${marks ? `（${marks}）` : ''}`;
    });
    return { ok: true, text: lines.join('\n') };
  },
  title: '会话列表',
};

const create: PlatformCapability = {
  args: [{ description: 'Optional name for it (e.g. 灯会计划); left out = named after the first thing said in it.', key: 'title', type: 'string' }],
  description: 'Start a new blank conversation with the user when they ask for one ("新开一个会话/新建对话/另开一个聊"). On the phone only the phone moves to it.',
  describe: () => '新开一个会话',
  group: GROUP,
  id: 'chat.session_new',
  risk: 'personal',
  run: (context, args) => {
    const petId = petOf(context);
    if (!petId) return { ok: false, text: '只有私聊能开新会话。' };
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const fromPhone = isPhoneSessionTurn(petId);
    const created = createChatSession(context.configRef.current, petId, { activate: !fromPhone, title });
    context.onUpdateConfig(created.config, { persist: true });
    if (fromPhone) setPhoneChatSession(petId, created.session.id);
    return { ok: true, text: `开好了新会话「${created.session.title}」，${fromPhone ? '手机上接下来的话都在这里聊' : '接下来就在这里聊'}，和之前的分开。` };
  },
  title: '新开会话',
};

const switchTo: PlatformCapability = {
  args: [{ description: 'Which one: 主会话 / main, or words of its name.', key: 'which', required: true, type: 'string' }],
  description: 'Move the conversation to another session when the user asks ("切到…那个会话""回主会话"). On the phone only the phone moves.',
  describe: () => '换到另一个会话',
  group: GROUP,
  id: 'chat.session_switch',
  risk: 'personal',
  run: (context, args) => {
    const petId = petOf(context);
    if (!petId) return { ok: false, text: '只有私聊有会话可换。' };
    const config = context.configRef.current;
    const { sessions } = readPetChatSessions(config, petId);
    const target = findChatSession(sessions, typeof args.which === 'string' ? args.which : '');
    if (!target) return { ok: false, text: `没找到这个会话。现在有：${sessions.map((session) => session.title).join('、')}。` };
    if (isPhoneSessionTurn(petId)) {
      setPhoneChatSession(petId, target.id);
      return { ok: true, text: `手机上接下来在「${target.title}」里聊。` };
    }
    if (currentChatSessionId(petId) === target.id) return { ok: true, text: `本来就在「${target.title}」里。` };
    context.onUpdateConfig(switchChatSession(config, petId, target.id), { persist: true });
    return { ok: true, text: `换到「${target.title}」了。` };
  },
  title: '切换会话',
};

export const CHAT_SESSION_CAPABILITIES: PlatformCapability[] = [list, create, switchTo];
