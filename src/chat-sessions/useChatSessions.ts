// Pet window: tells the session runtime where the config is, and names a new session after its
// first exchange: at once the start of the user's first line ("会话 2" → "明天去看灯会的事…"),
// then, once she has answered, a short summary from the model (12-12). A name the user typed is
// never replaced.
import { useEffect, type MutableRefObject } from 'react';
import { desktopPetChatStore } from '../chatStore';
import { resolveChatMessageMode, resolveChatMessagePetId } from '../components/chat/chatMessageScopeUtils';
import type { ChatMessage, PetConfig, PetConfigUpdateHandler } from '../types';
import { bindChatSessionConfig } from './chatSessionRuntime';
import { hasDefaultTitle, messageSessionId, readPetChatSessions, renameChatSession, titleFromFirstMessage, wantsAutoTitle } from './chatSessions';
import { requestSessionTitle } from './sessionTitleSummary';

/** The session's own first user line and her first reply after it (a branch's copied lines don't count). */
export function firstSessionExchange(messages: ChatMessage[], petId: string, sessionId: string) {
  const own = messages.filter((message) => (
    resolveChatMessageMode(message) === 'single'
    && resolveChatMessagePetId(message) === petId
    && messageSessionId(message) === sessionId
    && !message.id?.includes(`~${sessionId}~`)
    && message.text.trim()
  ));
  const userIndex = own.findIndex((message) => message.role === 'user');
  if (userIndex < 0) return null;
  const reply = own.slice(userIndex + 1).find((message) => message.role !== 'user') ?? null;
  return { reply, user: own[userIndex] };
}

export function useChatSessions({ configRef, onUpdateConfig }: {
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
}) {
  bindChatSessionConfig(() => configRef.current);

  useEffect(() => {
    let lastKey = '';
    const asked = new Set<string>();
    const check = () => {
      const { isTyping, messages } = desktopPetChatStore.getState();
      const key = `${messages.length}:${isTyping}`;
      if (key === lastKey) return;
      lastKey = key;
      const config = configRef.current;
      let next = config;
      for (const [petId, entry] of Object.entries(config.chatSessions ?? {})) {
        for (const session of entry.sessions ?? []) {
          if (!wantsAutoTitle(session)) continue;
          const exchange = firstSessionExchange(messages, petId, session.id);
          if (!exchange) continue;
          if (hasDefaultTitle(session)) {
            const title = titleFromFirstMessage(exchange.user.text);
            if (title) next = renameChatSession(next, petId, session.id, title, 'first-line');
          }
          // Her reply is finished once she stops typing; ask once per session per start.
          const askKey = `${petId}:${session.id}`;
          if (!exchange.reply || isTyping || asked.has(askKey)) continue;
          asked.add(askKey);
          void requestSessionTitle(exchange.user.text, exchange.reply.text, config.settings).then((title) => {
            if (!title) return;
            const latest = configRef.current;
            const current = readPetChatSessions(latest, petId).sessions.find((item) => item.id === session.id);
            if (!current || !wantsAutoTitle(current)) return;
            onUpdateConfig(renameChatSession(latest, petId, session.id, title, 'summary'), { persist: true });
          });
        }
      }
      if (next !== config) onUpdateConfig(next, { persist: true });
    };
    return desktopPetChatStore.subscribe(check);
  }, [configRef, onUpdateConfig]);
}
