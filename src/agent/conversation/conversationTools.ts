import { executeMemoryAction } from '../agentRuntimeMemoryTools';
import { type AgentRuntimeExecutorContext } from '../agentRuntimeExecutor';
import { listPlatformCapabilities, runPlatformCapability } from '../../platform-capabilities/platformCapabilityRegistry';
import type { PlatformCapability, PlatformCapabilityContext } from '../../platform-capabilities/platformCapabilityTypes';
import { isCapabilityEnabledForPet } from '../../plugins/pluginCapabilityAccess';
import type { PetConfig, PetConfigUpdateHandler } from '../../types';
import type { AgentChatCommandHandler } from '../agentChatCommand';
import { listConversationAgentBridgeTools } from './conversationAgentBridgeTools';
import type { ConversationDesktopSession } from './conversationDesktopTools';
import { conversationDesktopIconTool } from './conversationDesktopIconTool';
import { conversationWindowMoveTool } from './conversationWindowMoveTool';
import { conversationFileTool } from './conversationFileTools';
import type { ConversationToolCall, ConversationToolDefinition } from './conversationToolTypes';
import type { GoalVerification } from './conversationGoalCheck';
import { collectConversationTools, registerConversationToolProvider, type ConversationToolScope } from './conversationToolProviders';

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
  requestApproval: (request: { detail: string; irreversible?: boolean; title: string }) => Promise<boolean>;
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
  confirmation: (args: Record<string, unknown>) => string | null;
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
  name: string;
  ok: boolean;
  /** verify_goal: how the end state checked out. */
  verification?: GoalVerification;
}

const CAPABILITY_PREFIX = 'cap_';

export function capabilityToolName(id: string) {
  return `${CAPABILITY_PREFIX}${id.replace(/[^a-zA-Z0-9_-]/gu, '__')}`;
}

function capabilityTool(capability: PlatformCapability): ConversationTool {
  const properties = Object.fromEntries(capability.args.map((arg) => [arg.key, {
    description: arg.description,
    type: arg.type,
    ...(arg.enumValues ? { enum: arg.enumValues } : {}),
  }]));
  return {
    confirmation: (args) => (capability.risk === 'change' && (capability.confirmWhen?.(args) ?? true) ? capability.describe(args) : null),
    ordered: capability.risk === 'change',
    ...(capability.irreversible ? { irreversible: capability.irreversible } : {}),
    definition: {
      function: {
        description: `【${capability.group}】${capability.title}。${capability.description}`,
        name: capabilityToolName(capability.id),
        parameters: {
          properties,
          required: capability.args.filter((arg) => arg.required).map((arg) => arg.key),
          type: 'object',
        },
      },
      type: 'function',
    },
    run: async (runtime, args) => {
      const result = await runPlatformCapability(runtime, { args, capability: capability.id });
      if (result.ok && result.endsReply) return { content: result.text, endsReply: result.endsReply };
      return result.ok ? result.text : `失败：${result.text}`;
    },
  };
}

const memoryTool: ConversationTool = {
  confirmation: (args) => (args.action === 'forget' ? `让所有角色忘掉「关于你」里和“${String(args.query ?? '')}”有关的记忆` : null),
  // Forgetting cannot be taken back.
  irreversible: (args) => args.action === 'forget',
  definition: {
    function: {
      description: '「关于你」共享记忆：所有角色都知道的、关于用户本人的事实。recall 查询；remember 记住（默认直接记住；用户关掉“自动记住”时，要等用户在侧栏批准）；forget 删除。用户只是闲聊时不要调用。',
      name: 'memory',
      parameters: {
        properties: {
          action: { enum: ['recall', 'remember', 'forget'], type: 'string' },
          kind: { enum: ['profile', 'preference', 'promise', 'event', 'other'], type: 'string' },
          query: { description: 'recall/forget 的关键词', type: 'string' },
          value: { description: 'remember 时要记住的一句话事实，只写用户自己说的内容', type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  run: async (runtime, args) => {
    const result = await executeMemoryAction(
      { configRef: runtime.configRef, onUpdateConfig: runtime.onUpdateConfig, petId: runtime.petId } as unknown as AgentRuntimeExecutorContext,
      { goal: '', input: args, name: 'execute_memory_action' },
    );
    return result.responseText;
  },
};

const todoLists = new WeakMap<object, string>();

/** A checklist the model keeps for long tasks so it does not lose the goal halfway. */
const todosTool: ConversationTool = {
  confirmation: () => null,
  definition: {
    function: {
      description: '长任务（三步以上）的待办清单：开始时列出步骤，每完成一步就重新提交整张清单并把做完的标成 [x]。只是记给自己看的，不会显示给用户。',
      name: 'update_todos',
      parameters: {
        properties: { todos: { description: '整张清单，一行一项，例如 “[x] 打开记事本\n[ ] 输入文字”', type: 'string' } },
        required: ['todos'],
        type: 'object',
      },
    },
    type: 'function',
  },
  run: async (runtime, args) => {
    const todos = typeof args.todos === 'string' ? args.todos.trim() : '';
    if (!todos) return '需要 todos。';
    todoLists.set(runtime, todos);
    const left = todos.split(/\r?\n/u).filter((line) => /^\s*\[ \]/u.test(line)).length;
    return left ? `已更新，还剩 ${left} 项。` : '已更新，全部完成了；确认结果后回复用户。';
  },
};

// The built-in sources of tools, in the order they have always had (see conversationToolProviders).
registerConversationToolProvider({
  id: 'platform-capabilities',
  order: 10,
  tools: (scope) => listPlatformCapabilities().filter((capability) => isCapabilityEnabledForPet(capability.id, scope.petId)).map(capabilityTool),
});
registerConversationToolProvider({ id: 'memory', order: 20, tools: () => [memoryTool] });
registerConversationToolProvider({ id: 'files', order: 30, tools: () => [conversationFileTool] });
registerConversationToolProvider({ id: 'desktop-icons', order: 40, tools: () => [conversationDesktopIconTool] });
registerConversationToolProvider({ id: 'window-move', order: 50, tools: () => [conversationWindowMoveTool] });
registerConversationToolProvider({ id: 'todos', order: 60, tools: () => [todosTool] });
registerConversationToolProvider({
  id: 'desktop-session',
  order: 70,
  tools: (scope) => (scope.desktop?.tools ?? []).map((desktopTool) => ({
    changesState: () => Boolean(desktopTool.changesState),
    confirmation: () => null,
    definition: desktopTool.definition,
    run: (_runtime, args) => desktopTool.run(args),
    sequential: true,
  })),
});
registerConversationToolProvider({ id: 'agent-bridge', order: 80, tools: (scope) => listConversationAgentBridgeTools(scope) });

function buildTools(scope: ConversationToolScope) {
  return collectConversationTools(scope);
}

/** Stable order so the request prefix stays cacheable. */
export function listConversationToolDefinitions(runtime: ConversationToolScope) {
  return [...buildTools(runtime).values()].map((tool) => tool.definition);
}

const approvedStepsByRuntime = new WeakMap<ConversationToolRuntime, Set<string>>();

function parseArgs(raw: string): Record<string, unknown> | null {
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

/**
 * What she typed (a password, a verification code) is not kept in the step record that is saved
 * with the chat (12-08): only how long it was.
 */
export function redactTypedText(call: Pick<ConversationToolCall, 'arguments' | 'name'>) {
  if (call.name !== 'type_text') return call.arguments;
  const args = parseArgs(call.arguments);
  if (!args || typeof args.text !== 'string') return call.arguments;
  return JSON.stringify({ ...args, text: `（${args.text.length} 个字，已隐藏）` });
}

async function runOne(tools: Map<string, ConversationTool>, runtime: ConversationToolRuntime, call: ConversationToolCall): Promise<ConversationToolResult> {
  const args = parseArgs(call.arguments);
  if (tools.has(call.name) && args) runtime.progress?.stepStarted(call.id, call.name, args);
  const result = await runOneStep(tools, runtime, call);
  const shown = 'compact' in result && typeof result.compact === 'string' ? result.compact : result.content;
  const trace = `${redactTypedText(call).slice(0, 200)} → ${shown.replace(/\s+/gu, ' ').slice(0, 300)}`;
  runtime.progress?.stepFinished(call.id, result.ok, trace);
  return result;
}

async function runOneStep(tools: Map<string, ConversationTool>, runtime: ConversationToolRuntime, call: ConversationToolCall): Promise<ConversationToolResult> {
  const tool = tools.get(call.name);
  const fail = (content: string) => ({ content, id: call.id, name: call.name, ok: false });
  if (!tool) return fail(`没有叫 ${call.name} 的工具。`);
  const args = parseArgs(call.arguments);
  if (!args) return fail('参数不是合法的 JSON，请重新调用。');
  const cancelled = () => fail('已取消：用户点了停止。');
  if (runtime.signal?.aborted) return cancelled();
  const confirmation = tool.confirmation(args);
  // The same step approved once in this reply is not asked again (launching the same app
  // twice stacked two identical cards in the chat).
  const approvedSteps = approvedStepsByRuntime.get(runtime) ?? new Set<string>();
  if (confirmation && !approvedSteps.has(confirmation)) {
    const approved = await untilStopped(runtime.requestApproval({ detail: confirmation, irreversible: tool.irreversible?.(args), title: confirmation }), runtime.signal);
    if (approved === CANCELLED) return cancelled();
    if (!approved) return fail('用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。');
    approvedSteps.add(confirmation);
    approvedStepsByRuntime.set(runtime, approvedSteps);
  }
  try {
    const output = await untilStopped(Promise.resolve(tool.run(runtime, args)), runtime.signal);
    if (output === CANCELLED) return cancelled();
    const ok = toolOutputOk(output);
    const changedState = Boolean(tool.changesState?.(args)) && ok;
    return typeof output === 'string'
      ? { changedState, content: output, id: call.id, name: call.name, ok }
      : { ...output, changedState, id: call.id, name: call.name, ok };
  } catch (error) {
    return fail(`执行出错：${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Runs one round of tool calls. Calls that need no confirmation run in parallel; ones that
 * ask the user run one at a time so approval cards don't stack up.
 */
export async function runConversationToolCalls(runtime: ConversationToolRuntime, calls: ConversationToolCall[]) {
  const tools = buildTools(runtime);
  const results = new Map<string, ConversationToolResult>();
  await Promise.all(calls.map((call) => {
    const tool = tools.get(call.name);
    const args = tool?.prepare ? parseArgs(call.arguments) : null;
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
    const args = tool ? parseArgs(call.arguments) : null;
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
