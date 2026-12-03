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
    await send();
  } finally {
    // Only her own switch (asked for on the phone) moves the phone's target; a click in the PC
    // window meanwhile does not.
    const after = desktopPetChatStore.getState();
    save(characterSwitchedAt >= startedAt ? { mode: after.chatMode, petId: after.activePetId } : target);
  }
}
