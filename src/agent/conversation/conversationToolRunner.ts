import { isCommandApprovedToday, noteCommandApprovedToday } from '../approval/dailyApproval';
import type { ConversationTool, ConversationToolResult, ConversationToolRuntime } from './conversationToolContract';
import { parseToolArgs, redactTypedText, toolOutputOk } from './conversationToolOutput';
import { collectConversationTools } from './conversationToolProviders';
import type { ConversationToolCall } from './conversationToolTypes';
import { createRepeatedFailures, withNextStep } from './failureNextStep';
import { identifyStep } from './stepFailures';

// Runs the tool calls of one round: asks first where a tool wants it, keeps the order, stops at once.

const approvedStepsByRuntime = new WeakMap<ConversationToolRuntime, Set<string>>();
const repeatedFailuresByRuntime = new WeakMap<ConversationToolRuntime, ReturnType<typeof createRepeatedFailures>>();
/** Looking again is often right (a window that is still opening), a goal check likewise. */
const LOOKS_AGAIN = new Set(['list_windows', 'read_window', 'verify_goal']);
const PREPARE_TIMEOUT_MS = 10_000;
const CANCELLED = Symbol('cancelled');

/**
 * Resolves with CANCELLED as soon as the reply is stopped. Calls that need no confirmation run in
 * parallel (Promise.all), so one tool that ignores the signal used to hold the whole round open
 * after 停止 (outside review 12-06); now the round ends at once and late results are dropped.
 */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T | typeof CANCELLED> {
  if (!signal) return work;
  if (signal.aborted) return Promise.resolve(CANCELLED);
  return new Promise((resolve, reject) => {
    const stop = () => resolve(CANCELLED);
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** A failed step goes back to her in plain words, with what to do next and whether she just did the same. */
function explained(runtime: ConversationToolRuntime, call: ConversationToolCall, args: Record<string, unknown> | null, result: ConversationToolResult): ConversationToolResult {
  const repeated = repeatedFailuresByRuntime.get(runtime) ?? createRepeatedFailures();
  repeatedFailuresByRuntime.set(runtime, repeated);
  if (result.ok) {
    if (result.changedState) repeated.changed();
    return result;
  }
  if (result.verification || runtime.signal?.aborted) return result;
  const content = withNextStep(call.name, result.content);
  return { ...result, content: LOOKS_AGAIN.has(call.name) || !args ? content : repeated.note(call.name, args, content) };
}

async function runOne(tools: Map<string, ConversationTool>, runtime: ConversationToolRuntime, call: ConversationToolCall): Promise<ConversationToolResult> {
  const args = parseToolArgs(call.arguments);
  if (tools.has(call.name) && args) runtime.progress?.stepStarted(call.id, call.name, args);
  const result = explained(runtime, call, args, await runOneStep(tools, runtime, call));
  const shown = 'compact' in result && typeof result.compact === 'string' ? result.compact : result.content;
  const trace = `${redactTypedText(call).slice(0, 200)} → ${shown.replace(/\s+/gu, ' ').slice(0, 300)}`;
  runtime.progress?.stepFinished(call.id, result.ok, trace);
  return result;
}

async function runOneStep(tools: Map<string, ConversationTool>, runtime: ConversationToolRuntime, call: ConversationToolCall): Promise<ConversationToolResult> {
  const tool = tools.get(call.name);
  let looks = false;
  const fail = (content: string) => ({ content, id: call.id, looks, name: call.name, ok: false, step: identifyStep(call.name, parseToolArgs(call.arguments)) });
  if (!tool) return fail(`没有叫 ${call.name} 的工具。`);
  const args = parseToolArgs(call.arguments);
  if (!args) return fail('参数不是合法的 JSON，请重新调用。');
  const cancelled = () => fail('已取消：用户点了停止。');
  if (runtime.signal?.aborted) return cancelled();
  const confirmation = tool.confirmation(args, runtime.request);
  looks = !confirmation && !tool.ordered && !tool.changesState?.(args);
  // The same step approved once in this reply is not asked again (launching the same app
  // twice stacked two identical cards in the chat).
  const approvedSteps = approvedStepsByRuntime.get(runtime) ?? new Set<string>();
  // The very same command the user already agreed to today is not asked about again.
  // Compared in full: the text on the card is cut off for long ones.
  const command = call.name === 'run_command' ? JSON.stringify([args.command, args.cwd ?? '', args.shell ?? '']) : null;
  if (confirmation && !approvedSteps.has(confirmation) && !(command && isCommandApprovedToday(command))) {
    const approved = await untilStopped(runtime.requestApproval({ detail: confirmation, irreversible: tool.irreversible?.(args), title: confirmation }), runtime.signal);
    if (approved === CANCELLED) return cancelled();
    if (!approved) return fail('用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。');
    approvedSteps.add(confirmation);
    if (command) noteCommandApprovedToday(command);
    approvedStepsByRuntime.set(runtime, approvedSteps);
  }
  try {
    const output = await untilStopped(Promise.resolve(tool.run(runtime, args)), runtime.signal);
    if (output === CANCELLED) return cancelled();
    const ok = toolOutputOk(output);
    const changedState = Boolean(tool.changesState?.(args)) && ok;
    if (typeof output === 'string') return { changedState, content: output, id: call.id, looks, name: call.name, ok, step: identifyStep(call.name, args) };
    const { target, ...rest } = output;
    return { ...rest, changedState, id: call.id, looks, name: call.name, ok, step: identifyStep(call.name, args, target) };
  } catch (error) {
    return fail(`执行出错：${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Runs one round of tool calls. Calls that need no confirmation run in parallel; ones that
 * ask the user run one at a time so approval cards don't stack up.
 */
export async function runConversationToolCalls(runtime: ConversationToolRuntime, calls: ConversationToolCall[]) {
  const tools = collectConversationTools(runtime);
  const results = new Map<string, ConversationToolResult>();
  await Promise.all(calls.map((call) => {
    const tool = tools.get(call.name);
    const args = tool?.prepare ? parseToolArgs(call.arguments) : null;
    // Never let preparing hold up the round for long; without it the call just asks.
    return tool?.prepare && args
      ? Promise.race([tool.prepare(args).catch(() => undefined), new Promise<void>((resolve) => { setTimeout(resolve, PREPARE_TIMEOUT_MS); })])
      : undefined;
  }));
  // In the order the model asked (12-12 outside review: all parallel calls ran first, so
  // "change it, then read it" read the old value). Only look-ups next to each other run together;
  // anything that asks, must run alone, or changes something waits for what came before it.
  const isLookUp = (call: ConversationToolCall) => {
    const tool = tools.get(call.name);
    const args = tool ? parseToolArgs(call.arguments) : null;
    return !tool || !args || (!tool.sequential && !tool.ordered && !tool.confirmation(args) && !tool.changesState?.(args));
  };
  for (let index = 0; index < calls.length;) {
    if (runtime.signal?.aborted) break;
    let end = index + 1;
    if (isLookUp(calls[index])) while (end < calls.length && isLookUp(calls[end])) end += 1;
    const batch = calls.slice(index, end);
    (await Promise.all(batch.map((call) => runOne(tools, runtime, call)))).forEach((result) => results.set(result.id, result));
    index = end;
  }
  return calls.map((call) => results.get(call.id) ?? { content: '已取消。', id: call.id, name: call.name, ok: false });
}
