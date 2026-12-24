import type { LoopAction } from '../../loop/loopActions';
import type { LoopActionOutcome } from '../../loop/loopExecutor';
import type { LoopElement } from '../../loop/elementMarks';
import type { LoopWindow, LoopWindowObservation } from '../../loop/observationTiers';
import type { GoalCheckReaders, GoalVerification } from '../conversationGoalCheck';
import type { ConversationToolDefinition } from '../conversationToolTypes';

export interface DesktopToolDependencies {
  /** Asks the window to close (like its × button); resolves with an error message, or null. */
  closeWindow: (window: LoopWindow) => Promise<string | null>;
  executeLoop: (action: LoopAction, context: { elements: LoopElement[]; focus: LoopWindow | null; windows: LoopWindow[] }) => Promise<LoopActionOutcome>;
  focusWindow: (window: LoopWindow) => Promise<void>;
  /** Sends one raw input request; resolves with an error message, or null on success. */
  input: (request: Record<string, unknown>) => Promise<string | null>;
  /** Opens a URL in the default browser; resolves with an error message, or null. */
  openUrl: (url: string) => Promise<string | null>;
  look: ((observation: LoopWindowObservation, question: string) => Promise<{ answer: string; elements: LoopElement[] }>) | null;
  observeElements: (window: LoopWindow) => Promise<LoopWindowObservation>;
  observeScreen: () => Promise<LoopWindowObservation>;
  observeWindows: () => Promise<{ active: LoopWindow | null; windows: LoopWindow[] }>;
  sleep: (ms: number) => Promise<void>;
  /** Draws where she is about to click (actionMarkerService.cjs); null when switched off. */
  showMarker?: ((point: { x: number; y: number }, label: string) => Promise<void>) | null;
  /** What verify_goal reads besides windows: screens, files, her browser's tabs. */
  goalReaders: Pick<GoalCheckReaders, 'listBrowserPages' | 'listDisplays' | 'readFile'>;
}

export interface DesktopToolResult {
  /** Shorter form that replaces this result once a newer observation exists. */
  compact?: string;
  content: string;
  /** false: the step did not work (see ConversationToolOutput). */
  ok?: boolean;
  /** Stop and ask the user. */
  stopAndAsk?: boolean;
  /** What the step acted on, in words (see ConversationToolOutput.target). */
  target?: string;
  /** verify_goal only: how the end state checked out. */
  verification?: GoalVerification;
}

export interface ConversationDesktopTool {
  /** The step changes something on the computer, so the task needs a final check (verify_goal). */
  changesState?: boolean;
  definition: ConversationToolDefinition;
  run: (args: Record<string, unknown>) => Promise<DesktopToolResult>;
}

export interface ConversationDesktopSession {
  tools: ConversationDesktopTool[];
}

/** The app's own windows are never what she works on. */
export const OWN_WINDOW = /^(?:AI Pets Hub|AI Desktop Pet)\b/iu;

export function tool(name: string, description: string, properties: Record<string, unknown>, required: string[], run: ConversationDesktopTool['run']): ConversationDesktopTool {
  return {
    definition: { function: { description, name, parameters: { properties, required, type: 'object' } }, type: 'function' },
    run,
  };
}

export function text(args: Record<string, unknown>, key: string) {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}
