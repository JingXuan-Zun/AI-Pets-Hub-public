// Which session a character's private chat is in right now, for code that has no config at hand
// (the chat store tagging new messages, history scoping). Each window binds its own config; a
// phone turn temporarily puts its messages in the phone's session (main unless asked otherwise)
// without changing what the PC window shows.
import type { PetConfig } from '../types';
import { activeChatSessionId, MAIN_CHAT_SESSION_ID } from './chatSessions';

let readConfig: (() => PetConfig | null) | null = null;
const overrides = new Map<string, string>();

export function bindChatSessionConfig(read: () => PetConfig | null) {
  readConfig = read;
}

export function currentChatSessionId(petId: string | null | undefined) {
  if (!petId) return MAIN_CHAT_SESSION_ID;
  const override = overrides.get(petId);
  if (override) return override;
  const config = readConfig?.();
  return config ? activeChatSessionId(config, petId) : MAIN_CHAT_SESSION_ID;
}

/** A phone turn is running for this character (her tools then change the phone's session, not the PC's). */
export function isPhoneSessionTurn(petId: string | null | undefined) {
  return Boolean(petId && overrides.has(petId));
}

/** Runs one turn (a phone message and her reply) in `sessionId` for this character. */
export async function withChatSessionOverride<T>(petId: string, sessionId: string, run: () => Promise<T>) {
  const previous = overrides.get(petId);
  overrides.set(petId, sessionId);
  try {
    return await run();
  } finally {
    if (previous) overrides.set(petId, previous);
    else overrides.delete(petId);
  }
}
