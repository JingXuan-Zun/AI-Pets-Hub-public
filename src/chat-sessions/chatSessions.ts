// Several conversations with one character (12-11, user): a main one plus side branches she keeps
// apart. Messages carry `sessionId`; none means the main session, so all history before this
// feature is the main session. The list and the open session per character live in the config
// (saved, and shared by the pet and chat windows). Only private chats have sessions.
import type { ChatMessage, PetConfig } from '../types';

export const MAIN_CHAT_SESSION_ID = 'main';
const MAIN_TITLE = '主会话';
const MAX_SESSIONS_PER_PET = 30;

export interface ChatSessionMeta {
  id: string;
  title: string;
  createdAt: number;
  /** Branched from another session at one of its messages ("从这里分支"). */
  forkedFrom?: { sessionId: string; messageId: string } | null;
  /**
   * Where the title came from: the start of the user's first line (a stand-in), a model summary of
   * the first exchange, or the user (never replaced). Missing = the default "会话 N" / "分支 N".
   */
  titleSource?: ChatSessionTitleSource;
}

export type ChatSessionTitleSource = 'first-line' | 'summary' | 'user';

export interface PetChatSessions {
  activeId: string;
  sessions: ChatSessionMeta[];
}

export type ChatSessionsConfig = Record<string, PetChatSessions>;

export function messageSessionId(message: Pick<ChatMessage, 'sessionId'>) {
  return message.sessionId || MAIN_CHAT_SESSION_ID;
}

function mainSession(): ChatSessionMeta {
  return { createdAt: 0, id: MAIN_CHAT_SESSION_ID, title: MAIN_TITLE };
}

/** The character's sessions, main first; tolerant of missing or damaged data. */
export function readPetChatSessions(config: Pick<PetConfig, 'chatSessions'>, petId: string): PetChatSessions {
  const raw = config.chatSessions?.[petId];
  const sessions = (Array.isArray(raw?.sessions) ? raw.sessions : [])
    .filter((session): session is ChatSessionMeta => Boolean(session && typeof session.id === 'string' && session.id && session.id !== MAIN_CHAT_SESSION_ID))
    .map((session) => ({ ...session, title: String(session.title || '新会话').slice(0, 40) }));
  const all = [mainSession(), ...sessions];
  const activeId = all.some((session) => session.id === raw?.activeId) ? raw!.activeId : MAIN_CHAT_SESSION_ID;
  return { activeId, sessions: all };
}

export function activeChatSessionId(config: Pick<PetConfig, 'chatSessions'>, petId: string) {
  return readPetChatSessions(config, petId).activeId;
}

function withPet(config: PetConfig, petId: string, next: PetChatSessions): PetConfig {
  return {
    ...config,
    chatSessions: {
      ...(config.chatSessions ?? {}),
      [petId]: { activeId: next.activeId, sessions: next.sessions.filter((session) => session.id !== MAIN_CHAT_SESSION_ID) },
    },
  };
}

let serial = 0;
function newSessionId() {
  serial += 1;
  return `s-${Date.now().toString(36)}-${serial.toString(36)}`;
}

/** A new session (blank, or branched from a message) that becomes the open one. */
export function createChatSession(config: PetConfig, petId: string, options: {
  title?: string;
  forkedFrom?: { sessionId: string; messageId: string };
  now?: number;
  /** false: add it without changing the session the PC window has open (made from the phone). */
  activate?: boolean;
} = {}) {
  const current = readPetChatSessions(config, petId);
  const branchCount = current.sessions.length;
  const session: ChatSessionMeta = {
    createdAt: options.now ?? Date.now(),
    forkedFrom: options.forkedFrom ?? null,
    id: newSessionId(),
    title: (options.title?.trim() || (options.forkedFrom ? `分支 ${branchCount}` : `会话 ${branchCount}`)).slice(0, 40),
  };
  // The oldest side sessions make room past the limit (their messages stay until deleted).
  const kept = [...current.sessions.slice(1), session].slice(-MAX_SESSIONS_PER_PET);
  return { config: withPet(config, petId, { activeId: options.activate === false ? current.activeId : session.id, sessions: [mainSession(), ...kept] }), session };
}

export function switchChatSession(config: PetConfig, petId: string, sessionId: string) {
  const current = readPetChatSessions(config, petId);
  if (!current.sessions.some((session) => session.id === sessionId) || current.activeId === sessionId) return config;
  return withPet(config, petId, { ...current, activeId: sessionId });
}

export function renameChatSession(
  config: PetConfig,
  petId: string,
  sessionId: string,
  title: string,
  titleSource: ChatSessionTitleSource = 'user',
) {
  const current = readPetChatSessions(config, petId);
  const cleaned = title.trim().slice(0, 40);
  if (!cleaned || sessionId === MAIN_CHAT_SESSION_ID) return config;
  return withPet(config, petId, {
    ...current,
    sessions: current.sessions.map((session) => (session.id === sessionId ? { ...session, title: cleaned, titleSource } : session)),
  });
}

/** The main session cannot be removed; removing the open one goes back to main. */
export function deleteChatSession(config: PetConfig, petId: string, sessionId: string) {
  const current = readPetChatSessions(config, petId);
  if (sessionId === MAIN_CHAT_SESSION_ID || !current.sessions.some((session) => session.id === sessionId)) return config;
  return withPet(config, petId, {
    activeId: current.activeId === sessionId ? MAIN_CHAT_SESSION_ID : current.activeId,
    sessions: current.sessions.filter((session) => session.id !== sessionId),
  });
}

/** A short title from the first thing the user said in a session (used once, while it has a default name). */
export function titleFromFirstMessage(text: string) {
  const cleaned = text.replace(/\s+/gu, ' ').replace(/[（(【\[][^）)】\]]*[）)】\]]/gu, '').trim();
  return cleaned.length > 16 ? `${cleaned.slice(0, 16)}…` : cleaned;
}

/** Still named automatically: the default name or the first-line stand-in (a summary may replace it). */
export function wantsAutoTitle(session: ChatSessionMeta) {
  return session.id !== MAIN_CHAT_SESSION_ID && session.titleSource !== 'user' && session.titleSource !== 'summary'
    && (session.titleSource === 'first-line' || hasDefaultTitle(session));
}

export function hasDefaultTitle(session: ChatSessionMeta) {
  return /^(?:会话|分支) \d+$/u.test(session.title);
}
