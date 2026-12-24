import './builtinConversationTools';
import { collectConversationTools, type ConversationToolScope } from './conversationToolProviders';

// The way in to the conversation tools for the rest of the app. The parts:
// conversationToolContract (types), builtinConversationTools (which tools there are, one file
// each), conversationToolProviders (registry), conversationToolRunner (runs a round),
// conversationToolOutput (reading arguments and results).

export type {
  ConversationTaskProgress,
  ConversationTool,
  ConversationToolOutput,
  ConversationToolResult,
  ConversationToolRuntime,
} from './conversationToolContract';
export { FAILED_OUTPUT, redactTypedText, toolOutputOk } from './conversationToolOutput';
export { runConversationToolCalls } from './conversationToolRunner';
export { capabilityToolName } from './tools/capabilityTools';

/** Stable order so the request prefix stays cacheable. */
export function listConversationToolDefinitions(runtime: ConversationToolScope) {
  return [...collectConversationTools(runtime).values()].map((tool) => tool.definition);
}
