import { createDeadEndCheck } from './desktop/desktopDeadEndCheck';
import { createDesktopGoalTool } from './desktop/desktopGoalTool';
import { createDesktopInputTools } from './desktop/desktopInputTools';
import { createDesktopReadTools, createDesktopWaitTool } from './desktop/desktopReadTools';
import { DesktopSession, type DesktopSessionOptions } from './desktop/desktopSession';
import type { ConversationDesktopSession } from './desktop/desktopToolTypes';
import { createDesktopWindowTools } from './desktop/desktopWindowTools';

// Fine-grained desktop tools for the conversation loop. The model reads a window as a
// numbered element list, acts on an element id (or a screen point), and every action
// returns what changed plus the fresh list, so it can judge success without a separate
// verification layer. Reuses the desktop loop's observation tiers, executor and approval
// policy: one approval for operating the computer, typing/sending/deleting asked each time.

export type { ConversationDesktopSession, ConversationDesktopTool, DesktopToolDependencies, DesktopToolResult } from './desktop/desktopToolTypes';

// Desktop steps that change something; a task that used one ends with verify_goal.
const CHANGING_DESKTOP_TOOLS = new Set(['launch_app', 'open_url', 'close_tab', 'close_window', 'click', 'type_text', 'press_keys', 'drag']);

/** The desktop tools of one reply; their order is part of the cacheable request. */
export function createConversationDesktopSession(options: DesktopSessionOptions): ConversationDesktopSession {
  const session = new DesktopSession(options);
  const withDeadEndCheck = createDeadEndCheck(session);
  const tools = [
    ...createDesktopReadTools(session),
    ...createDesktopWindowTools(session),
    ...createDesktopInputTools(session),
    createDesktopWaitTool(session),
    createDesktopGoalTool(session),
  ];
  return { tools: tools.map((entry) => ({ ...withDeadEndCheck(entry), changesState: CHANGING_DESKTOP_TOOLS.has(entry.definition.function.name) })) };
}
