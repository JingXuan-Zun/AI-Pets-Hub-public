import type { ConversationToolResult } from './conversationToolContract';
import type { ConversationToolCall } from './conversationToolTypes';

/**
 * The messages this reply adds after the user's: her tool calls and their results. Only the
 * newest window reading stays in full; older ones shrink to one line so a long task does not
 * resend every element list.
 */
export function createLoopMessages() {
  const messages: unknown[] = [];
  const compactable: Array<{ compact: string; message: { content: string } }> = [];
  return {
    /** Her words without a tool, and what she is asked about them (conversationSecondLook.ts). */
    addQuestion: (reply: string, question: string) => {
      messages.push({ content: reply, role: 'assistant' }, { content: question, role: 'user' });
    },
    addResults: (results: ConversationToolResult[]) => {
      if (results.some((result) => result.compact)) {
        compactable.splice(0).forEach((entry) => { entry.message.content = entry.compact; });
      }
      results.forEach((result) => {
        const message = { content: result.content, role: 'tool', tool_call_id: result.id };
        messages.push(message);
        if (result.compact) compactable.push({ compact: result.compact, message });
      });
    },
    addToolCalls: (text: string, calls: ConversationToolCall[]) => {
      messages.push({
        content: text || null,
        role: 'assistant',
        tool_calls: calls.map((call) => ({
          function: { arguments: call.arguments || '{}', name: call.name },
          id: call.id,
          ...(call.thoughtSignature ? { thought_signature: call.thoughtSignature } : {}),
          type: 'function',
        })),
      });
    },
    current: () => [...messages],
  };
}
