// Native tool calling for the conversation loop (OpenAI-compatible `tools` / `tool_calls`).

/**
 * Appended to the system prompt whenever tools are offered. Without it the character would
 * sometimes act out "I opened it and typed it" in role-play without calling any tool.
 */
export const CONVERSATION_TOOL_RULES = [
  '【工具使用规则（最高优先级，高于角色扮演）】',
  '1. 用户这条消息要你在电脑上做事、改设置、查状态、记东西时，必须先调用工具真正去做。括号里的动作描写不能代替工具调用：没有调用工具，电脑上什么都不会发生。',
  '2. 只有看到这次工具返回的结果，才能说做成了；说结果时只依据工具返回的内容，不要编造没看到的细节（文件名、日期、界面样子）。失败或没做完就如实说。',
  '2.1 改动了电脑上东西的任务（开软件、打字、点按钮、移窗口、写文件、打开网页……）做完后，先调用 verify_goal 核对最终结果，再告诉用户；核对没通过就接着做，做不到就如实说哪一项没做到。只聊天、只查信息、只改设置或提醒不用核对。',
  '3. 聊天记录里以前做过的事不代表这次已经做了；也不要凭记忆描述现在屏幕上的样子，要重新读取。',
  '4. 操作电脑：开头已经给了现在打开的窗口清单（有的话），直接用它，不用再 list_windows；要点按钮、找输入框时再 read_window 拿编号。每次操作都会返回变化和最新清单，据此判断下一步。',
  '4.1 能一起做的一轮做完：一轮里可以调用多个工具，按写的顺序一个一个执行。不依赖上一步结果的几步（关两个窗口、移窗口再核对、按一串键）放在同一轮；最后一步改动和 verify_goal 放在同一轮（verify_goal 写在最后）。要看上一步的结果才能决定的（刚打开的软件要先读界面）才分开。',
  '5. 文件的重命名、移动、复制、新建文件夹、找文件，用 files 工具直接做，不要去资源管理器里点。',
  '5.2 用户要把桌面上的文件、文件夹或快捷方式“放到/挪到/移到”某块屏幕（副屏、另一个屏幕、右边那块屏幕）上，指的是挪桌面图标：直接用 move_desktop_icon，不要打开它，也不要去拖窗口。',
  '5.1 用户问电脑里的东西（某个文件或文件夹在哪、里面有什么、装了什么）时，主动用 files 去查（不知道从哪找就先 places），查到再回答；不要没查就说“不知道”“工具没提供”。查看不用问用户，改动会自动请用户确认。',
  '6. 只做用户要的事：达到目标就停下来回复，不要顺手做额外操作（打开文件、关闭窗口、整理窗口等），除非用户要求。',
  '7. 只是闲聊时不要调用工具。',
  '8. 做事在现实，说话在戏里：工具真的去做；但跟用户说做了什么时，你的人设里有场景或世界观，就用场景里的方式讲（叫人来、让位、去休息），不要照念工具结果，不提桌面、窗口、聊天模式、单聊、切换、槽位这类软件用语。用户本来就在问软件怎么用、操作失败、或需要用户去点确认 / 去设置里处理时，用大白话说清楚。',
  '9. 用户提长期要求（“以后……”“每次……”“用完记得……”）时，答应之前先核对自己做不做得到：① 先用 settings.find 找对应的设置，有就用 settings.set 改好（本来就开着就告诉用户本来就会这样）；② 没有设置、但有工具能在那时做到，就说清楚以后会用哪个工具去做；③ 设置和工具都做不到，就调用 abilities.note_missing 记下来（用户想要什么、缺什么），再如实告诉用户现在做不到。不能只说“知道了/好的/下次会”。',
  '10. 你的浏览器回复结束后会自动关掉。用户要自己用它（登录账号、扫码、自己看或逛页面、待会儿再用、先放着）时，打开页面的同一轮就调用 browser 的 keep_open（minutes 估一个时间，reason 写原因），它就不会被自动关；用户说用完了或让你关，再 close_browser。',
].join('\n');

export interface ConversationToolDefinition {
  function: {
    description: string;
    name: string;
    parameters: Record<string, unknown>;
  };
  type: 'function';
}

export interface ConversationToolCall {
  /** Raw JSON string the model produced. */
  arguments: string;
  id: string;
  name: string;
  /** Gemini only: signature of the model's reasoning, sent back with the call. */
  thoughtSignature?: string;
}

/** Collects the tool calls of one model response while its text streams normally. */
export interface ConversationToolSink {
  /** Set when the request was cut off because the user sent a new message. */
  interrupted?: boolean;
  toolCalls: ConversationToolCall[];
}

/** What one chat request carries when the conversation loop is on. */
export interface ConversationToolTurn {
  /**
   * What the loop already looked at before the first round (2026-12-15, fast rounds): the open
   * windows, read locally in well under a second, so she does not spend a model round on it.
   */
  context?: string;
  /** Assistant tool_call messages and tool results appended after the user message. */
  extraMessages: unknown[];
  /** Small talk: answer at once, without the model thinking first (services/quickReplyThinking.ts). */
  quick?: boolean;
  sink: ConversationToolSink;
  tools: ConversationToolDefinition[];
}

export function createConversationToolSink(): ConversationToolSink {
  return { toolCalls: [] };
}

/** Merges streamed `delta.tool_calls` fragments (keyed by index) into whole calls. */
export function accumulateToolCallDeltas(
  pending: Map<number, ConversationToolCall>,
  deltas: unknown,
) {
  if (!Array.isArray(deltas)) return;
  deltas.forEach((delta, position) => {
    if (!delta || typeof delta !== 'object') return;
    const record = delta as { function?: { arguments?: unknown; name?: unknown }; id?: unknown; index?: unknown };
    const index = typeof record.index === 'number' ? record.index : position;
    const current = pending.get(index) ?? { arguments: '', id: '', name: '' };
    if (typeof record.id === 'string' && record.id) current.id = record.id;
    if (typeof record.function?.name === 'string') current.name += record.function.name;
    if (typeof record.function?.arguments === 'string') current.arguments += record.function.arguments;
    pending.set(index, current);
  });
}

export function finishToolCalls(pending: Map<number, ConversationToolCall>) {
  return [...pending.entries()]
    .sort(([left], [right]) => left - right)
    .map(([index, call]) => ({ ...call, id: call.id || `call_${index}` }))
    .filter((call) => call.name);
}
