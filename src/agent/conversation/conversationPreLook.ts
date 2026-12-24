import { looksLikeActionRequest } from './conversationRequestWords';
import type { ConversationToolRuntime } from './conversationToolContract';

const PRE_LOOK_TIMEOUT_MS = 1500;

/**
 * The open windows, read before the first round when the request is about doing something on the
 * computer and the desktop tools are offered; '' otherwise or when reading takes too long.
 */
export async function windowsBeforeFirstRound(runtime: ConversationToolRuntime) {
  const listWindows = runtime.desktop?.tools.find((tool) => tool.definition.function.name === 'list_windows');
  if (!listWindows || !looksLikeActionRequest(runtime.request)) return '';
  try {
    const result = await Promise.race([
      listWindows.run({}),
      new Promise<null>((resolve) => { setTimeout(() => resolve(null), PRE_LOOK_TIMEOUT_MS); }),
    ]);
    if (!result || !result.content) return '';
    return `【开始前已经看过：现在打开的窗口】\n${result.content}\n（这就是现在的情况，直接用；之后每次操作都会返回最新清单。）`;
  } catch {
    return '';
  }
}
