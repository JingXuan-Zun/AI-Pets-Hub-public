import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import type { ConversationToolResult } from './conversationToolContract';
import type { ConversationToolCall } from './conversationToolTypes';

// Dev-only trace for reviewing whole runs from DevTools (globalThis.__conversationLoopTrace); the
// runtime log rolls over too fast.
const MAX_TRACE_LINES = 300;

function pushTrace(line: string) {
  if (!import.meta.env?.DEV) return;
  const trace = ((globalThis as { __conversationLoopTrace?: string[] }).__conversationLoopTrace ??= []);
  trace.push(`${new Date().toLocaleTimeString()} ${line}`);
  if (trace.length > MAX_TRACE_LINES) trace.splice(0, trace.length - MAX_TRACE_LINES);
}

/** A reply that used no tool at all, to tell "chose not to" from "was not offered any". */
export function traceRoundWithoutTools(offered: number, text: string) {
  pushTrace(`第1轮没有调用工具（提供了 ${offered} 个）：${text.replace(/\s+/gu, ' ').slice(0, 60)}`);
}

export function logToolRound(round: number, calls: ConversationToolCall[], results: ConversationToolResult[]) {
  pushFrontendRuntimeLog('对话循环', `第 ${round} 轮调用了 ${results.length} 个工具`, {
    calls: calls.map((call) => `${call.name}${call.arguments && call.arguments !== '{}' ? call.arguments.slice(0, 60) : ''}`).join(' | '),
    failed: results.filter((result) => !result.ok).map((result) => result.name).join(', '),
  });
  pushTrace(`第${round}轮 ${results.map((result) => `${result.name}${result.ok ? '' : '✗'} ${calls.find((call) => call.id === result.id)?.arguments.slice(0, 80) ?? ''} → ${result.content.split('\n').slice(0, 2).join(' ').slice(0, 160)}`).join(' || ')}`);
}
