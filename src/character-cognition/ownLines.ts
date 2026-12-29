import { desktopPetChatStore } from '../chatStore';
import type { ChatMessage } from '../types';

// Every line a character says without being asked — a greeting, a wake, back from the web, a
// remark on the screen — wherever it was written. Seen where it lands, in the chat, so a new way of
// speaking up needs nothing extra. Her replies are not in here: they stream in and are looked at
// once finished (useCharacterCognition).

const NOT_HER_OWN_WORDS = /^(?:model-|approval|agent-|image-|chat-message|story|group|model-notice)/u;
/** Older ones are the history being loaded. */
const FRESH_MS = 60_000;

export function isOwnLine(message: ChatMessage, now: number) {
  return message.role === 'model'
    && Boolean(message.text?.trim())
    && (message.chatMode ?? 'single') === 'single'
    && !NOT_HER_OWN_WORDS.test(message.id ?? '')
    && now - (message.createdAt ?? now) < FRESH_MS
    && !/^【任务记录】/u.test(message.text);
}

export function watchOwnLines(onLine: (petId: string, text: string) => void) {
  const seen = new Set(desktopPetChatStore.getState().messages.map((message) => message.id));
  let last: ChatMessage[] | null = null;
  return desktopPetChatStore.subscribe(() => {
    const { messages } = desktopPetChatStore.getState();
    if (messages === last) return;
    last = messages;
    const now = Date.now();
    // Only the end can hold something new.
    for (const message of messages.slice(-12)) {
      if (!message.id || seen.has(message.id)) continue;
      seen.add(message.id);
      if (message.petId && isOwnLine(message, now)) onLine(message.petId, message.text);
    }
  });
}
