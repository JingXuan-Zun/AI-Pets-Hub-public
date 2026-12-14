// Session changes asked for in the chat window (or by her tools / the phone) run in the pet
// window, which owns the messages and saves the config.
import { forgetSessionMemories } from './sessionMemory';
import { desktopPetChatStore } from '../chatStore';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { PetConfig } from '../types';
import {
  createChatSession,
  deleteChatSession,
  readPetChatSessions,
  renameChatSession,
  switchChatSession,
} from './chatSessions';

export type ChatSessionAction =
  | { op: 'create'; petId: string; title?: string }
  | { op: 'switch'; petId: string; sessionId: string }
  | { op: 'rename'; petId: string; sessionId: string; title: string }
  | { op: 'delete'; petId: string; sessionId: string }
  | { op: 'fork'; petId: string; messageId: string; title?: string };

export function applyChatSessionAction(
  action: ChatSessionAction,
  io: { getConfig: () => PetConfig; updateConfig: (next: PetConfig) => void },
) {
  const config = io.getConfig();
  switch (action.op) {
    case 'create': {
      const created = createChatSession(config, action.petId, { title: action.title });
      io.updateConfig(created.config);
      pushFrontendRuntimeLog('会话', '新建会话', { petId: action.petId, sessionId: created.session.id });
      return created.session.id;
    }
    case 'fork': {
      const from = readPetChatSessions(config, action.petId).activeId;
      const created = createChatSession(config, action.petId, {
        forkedFrom: { messageId: action.messageId, sessionId: from },
        title: action.title,
      });
      desktopPetChatStore.copyChatSessionMessages(action.petId, from, action.messageId, created.session.id);
      io.updateConfig(created.config);
      pushFrontendRuntimeLog('会话', '从消息分支出新会话', { from, petId: action.petId, sessionId: created.session.id });
      return created.session.id;
    }
    case 'switch':
      io.updateConfig(switchChatSession(config, action.petId, action.sessionId));
      return action.sessionId;
    case 'rename':
      io.updateConfig(renameChatSession(config, action.petId, action.sessionId, action.title));
      return action.sessionId;
    case 'delete': {
      const removed = deleteChatSession(config, action.petId, action.sessionId);
      if (removed === config) return null;
      // What it learned goes with it; its memories in her graph are never recalled again (sessionMemory.ts).
      const next = forgetSessionMemories(removed, action.petId, action.sessionId);
      desktopPetChatStore.removeChatSessionMessages(action.petId, action.sessionId);
      io.updateConfig(next);
      pushFrontendRuntimeLog('会话', '删除会话', { petId: action.petId, sessionId: action.sessionId });
      return null;
    }
    default:
      return null;
  }
}
