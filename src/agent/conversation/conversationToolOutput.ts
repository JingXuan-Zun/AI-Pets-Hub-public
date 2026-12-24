import type { ConversationToolOutput } from './conversationToolContract';
import type { ConversationToolCall } from './conversationToolTypes';

// Reading what the model asked for and what a tool answered.

/** The call's arguments; null when they are not a JSON object. */
export function parseToolArgs(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

// Older tools report failures only as text ("结果：失败，…"): read from the opening words when a
// tool does not say ok itself. One list (the desktop dead-end check had its own copy).
export const FAILED_OUTPUT = /^(?:失败|结果：失败|不能用|用户没有同意|用户拒绝|没有找到窗口|最新清单里没有|看不懂位置|还不知道在哪个窗口)/u;

/** Whether a tool's output means it worked: its own ok, else the opening words. */
export function toolOutputOk(output: string | ConversationToolOutput) {
  if (typeof output !== 'string' && typeof output.ok === 'boolean') return output.ok;
  return !FAILED_OUTPUT.test(typeof output === 'string' ? output : output.content);
}

/**
 * What she typed (a password, a verification code) is not kept in the step record that is saved
 * with the chat (12-08): only how long it was.
 */
export function redactTypedText(call: Pick<ConversationToolCall, 'arguments' | 'name'>) {
  if (call.name !== 'type_text') return call.arguments;
  const args = parseToolArgs(call.arguments);
  if (!args || typeof args.text !== 'string') return call.arguments;
  return JSON.stringify({ ...args, text: `（${args.text.length} 个字，已隐藏）` });
}
