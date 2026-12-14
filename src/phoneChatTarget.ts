import { withChatSessionOverride } from './chat-sessions/chatSessionRuntime';
import { MAIN_CHAT_SESSION_ID, readPetChatSessions } from './chat-sessions/chatSessions';
import { desktopPetChatStore } from './chatStore';
import { getDesktopPetSlot } from './multiPetRoster';
import type { DesktopPetChatMode, PetConfig } from './types';

// The phone conversation (QQ, WeChat) keeps its own chat target, 2026-12-03.
//
// Phone messages used to land in whatever mode the PC chat window was in: browsing its group
// page turned every following QQ message into a group chat (user: "我什么都没说发一个消息，就全都是
// 群聊了"). Now the phone stays in a private chat with her character unless the user, on the phone,
// asks to switch (she does it with the chat.set_mode tool); that choice is kept for the phone.

const STORAGE_KEY = 'desktop-pet.phone-chat-target.v1';

export type PhoneChatTarget = { mode: DesktopPetChatMode; petId?: string };

function load(): PhoneChatTarget | null {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null');
    if (!parsed || !['single', 'group', 'story'].includes(parsed.mode)) return null;
    return { mode: parsed.mode, ...(typeof parsed.petId === 'string' ? { petId: parsed.petId } : {}) };
  } catch {
    return null;
  }
}

function save(target: PhoneChatTarget) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(target));
  } catch {
    // Remembering the phone's target is a convenience; never break a phone message over it.
  }
}

/** The phone's target: the saved one, else a private chat with the character active now. */
export function phoneChatTarget(config: PetConfig): PhoneChatTarget {
  const saved = load();
  const active = desktopPetChatStore.getState().activePetId;
  const petId = saved?.petId && getDesktopPetSlot(config, saved.petId)?.enabled ? saved.petId : active;
  return { mode: saved?.mode ?? 'single', petId };
}

/** Our phone app has its own private / group switch and picker: it sets the phone's target directly. */
export function setPhoneChatTarget(target: PhoneChatTarget) {
  save(target);
}

const SESSION_STORAGE_KEY = 'desktop-pet.phone-chat-sessions.v1';

function loadPhoneSessions(): Record<string, string> {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(SESSION_STORAGE_KEY) ?? 'null');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** The session the phone talks in with this character: main unless the user asked on the phone (or in our app). */
export function phoneChatSessionFor(config: PetConfig, petId: string) {
  const saved = loadPhoneSessions()[petId];
  return saved && readPetChatSessions(config, petId).sessions.some((session) => session.id === saved) ? saved : MAIN_CHAT_SESSION_ID;
}

/** Moves the phone's conversation with this character to a session (her chat.session tools, or our phone app). */
export function setPhoneChatSession(petId: string, sessionId: string) {
  try {
    const next = { ...loadPhoneSessions(), [petId]: sessionId };
    if (sessionId === MAIN_CHAT_SESSION_ID) delete next[petId];
    globalThis.localStorage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A convenience: the phone then simply stays in the main session.
  }
}

let characterSwitchedAt = 0;
/** She switched the chat mode with her tool (the user asked for it): called by chat.set_mode. */
export function noteCharacterChatSwitch() {
  characterSwitchedAt = Date.now();
}

/**
 * Sends a phone message within the phone's own conversation: the chat switches to it first, and a
 * switch she makes while answering (the user asked on the phone) becomes the phone's new target.
 */
export async function sendInPhoneConversation(config: PetConfig, send: () => Promise<void>) {
  const target = phoneChatTarget(config);
  const startedAt = Date.now();
  const state = desktopPetChatStore.getState();
  if (target.mode === 'single' && target.petId && state.activePetId !== target.petId) desktopPetChatStore.setActivePetId(target.petId);
  if (state.chatMode !== target.mode) desktopPetChatStore.setChatMode(target.mode);
  try {
    // Phone messages and her replies stay in the phone's session, whatever the PC window has open:
    // main unless the user asked on the phone for another one (12-11, user: "一般都是在主会话里").
    const petId = target.mode === 'single' ? (target.petId ?? desktopPetChatStore.getState().activePetId) : null;
    if (petId) await withChatSessionOverride(petId, phoneChatSessionFor(config, petId), send);
    else await send();
  } finally {
    // Only her own switch (asked for on the phone) moves the phone's target; a click in the PC
    // window meanwhile does not.
    const after = desktopPetChatStore.getState();
    save(characterSwitchedAt >= startedAt ? { mode: after.chatMode, petId: after.activePetId } : target);
  }
}
