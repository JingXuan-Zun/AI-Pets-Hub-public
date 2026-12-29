import type { PlatformCapabilityContext } from '../../platform-capabilities/platformCapabilityTypes';
import type { PetConfig, PetConfigUpdateHandler } from '../../types';
import type { AgentChatCommandHandler } from '../agentChatCommand';
import type { ConversationDesktopSession } from './conversationDesktopTools';
import type { GoalVerification } from './conversationGoalCheck';
import type { ConversationToolDefinition } from './conversationToolTypes';
import type { StepIdentity } from './stepFailures';

// What a tool of the conversation loop is, what it can reach and what it hands back. Types only:
// a new tool needs this file and builtinConversationTools.ts, not the runner.

/** What the tools can reach in the app; supplied by the chat session. */
export interface ConversationToolRuntime {
  configRef: { current: PetConfig };
  /** Fine-grained desktop tools (read a window, click, type, scroll, drag…) for this turn. */
  desktop?: ConversationDesktopSession;
  /** The existing Agent runtime, for the bridged tools (web pages, commands, skills, MCP…). */
  executeAgentCommand?: AgentChatCommandHandler;
  onUpdateConfig: PetConfigUpdateHandler;
  petId: string | null;
  /** The user's message this reply answers (tools that must follow an explicit wish read it). */
  request?: string;
  /** Shows pictures in the chat as a message from this character (e.g. a drawing it made). */
  presentImages?: (images: Array<{ dataUrl: string; mimeType: string; name: string; sizeBytes?: number }>, caption: string) => void;
  /** Long jobs (a drawing) run on after the reply; see PlatformCapabilityContext.runInBackground. */
  runInBackground?: PlatformCapabilityContext['runInBackground'];
  /** Shows a plain-language confirmation card and resolves with the user's answer. */
  /** irreversible: asked every time, even after "今天都允许" (decided from the text when left out). */
  /** `timeoutMs`: a question that closes itself (= no) when nobody answers. */
  requestApproval: (request: { detail: string; irreversible?: boolean; timeoutMs?: number; title: string }) => Promise<boolean>;
  /** Reports each tool call to the task card in the chat (plain-language progress only). */
  progress?: ConversationTaskProgress;
  signal?: AbortSignal | null;
}

export interface ConversationTaskProgress {
  /** `note` replaces the status words, e.g. 被新的消息打断，还没做完. */
  finish: (status: 'done' | 'failed' | 'cancelled' | 'budget', note?: string) => void;
  /** `trace`: the step's arguments and the start of its result, kept for diagnosis (not shown). */
  stepFinished: (id: string, ok: boolean, trace?: string) => void;
  stepStarted: (id: string, name: string, args: Record<string, unknown>) => void;
}

export interface ConversationTool {
  /**
   * The call changes something on the computer (a window, a file, a page), so the task should end
   * with verify_goal. Settings, reminders and other capabilities check their own writes.
   */
  changesState?: (args: Record<string, unknown>) => boolean;
  definition: ConversationToolDefinition;
  /** Returns the confirmation text when the call changes something; null runs it directly. */
  confirmation: (args: Record<string, unknown>, request?: string) => string | null;
  /**
   * Whether the confirmed step can NOT be taken back (sending, deleting, paying, anything from an
   * extension that does not say otherwise). The tool decides, not words in its title (audit 12-01):
   * true asks every time even after "今天都允许"; false is covered by it; undefined falls back to
   * the title words (which can only make it stricter).
   */
  irreversible?: (args: Record<string, unknown>) => boolean | undefined;
  /** Loads what `confirmation` needs to decide (e.g. which MCP tools are read-only) before it is asked. */
  prepare?: (args: Record<string, unknown>) => Promise<void>;
  run: (runtime: ConversationToolRuntime, args: Record<string, unknown>) => Promise<string | ConversationToolOutput>;
  /** Runs one at a time in call order (desktop actions depend on what the previous one did). */
  sequential?: boolean;
  /** Changes something even when it does not ask first: keeps its place in the call order. */
  ordered?: boolean;
}

/**
 * What a tool hands back. `ok` and `stopAndAsk` are the tool's own word (audit 12-01, item 5): the
 * loop used to guess them from how the text began, so "没有找到窗口「…」" counted as a success.
 * A plain string (older tools) is still read by its opening words, as a fallback.
 */
export interface ConversationToolOutput {
  compact?: string;
  content: string;
  endsReply?: string;
  /** false: the step did not work (not counted as done, nothing changed). Unset: read from the text. */
  ok?: boolean;
  /** Stop here and ask the user (too many failed steps, a sign-in wall, a step limit). */
  stopAndAsk?: boolean;
  /** What the step acted on, in words (a window and button), when the arguments only hold a list number. */
  target?: string;
  verification?: GoalVerification;
}

export interface ConversationToolResult {
  /** The call worked and changed something on the computer (see ConversationTool.changesState). */
  changedState?: boolean;
  /** Shorter form that replaces this result in later rounds once a newer one has `compact` too. */
  compact?: string;
  content: string;
  /** Words that end the reply here, with no further round (the next round would go to another model). */
  endsReply?: string;
  /** The tool says: stop here and ask the user. */
  stopAndAsk?: boolean;
  id: string;
  /** The step only looks and changes nothing, whether it worked or not. */
  looks?: boolean;
  name: string;
  ok: boolean;
  /** Action + target, so a failure is matched only by doing the same thing again (stepFailures.ts). */
  step?: StepIdentity;
  /** verify_goal: how the end state checked out. */
  verification?: GoalVerification;
}
