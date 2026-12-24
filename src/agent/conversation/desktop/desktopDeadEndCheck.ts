import type { LoopWindow } from '../../loop/observationTiers';
import { toolOutputOk } from '../conversationToolOutput';
import { FAILURES_BEFORE_STOP, SIGN_IN_TITLE, SIGN_IN_WALL } from '../desktopDeadEnds';
import type { DesktopSession } from './desktopSession';
import { OWN_WINDOW, type ConversationDesktopTool } from './desktopToolTypes';

// Every result is checked for dead ends: a sign-in / activation wall, or several failed steps
// in a row. Either way she is told to stop and tell the user instead of retrying.
export function createDeadEndCheck(s: DesktopSession) {
  let failuresInARow = 0;
  const warnedWalls = new Set<string>();
  const findWall = () => {
    const shown = [s.active, s.focus, ...s.windows].filter((window): window is LoopWindow => Boolean(window) && !OWN_WINDOW.test((window as LoopWindow).title));
    const byTitle = shown.find((window) => SIGN_IN_WALL.test(window.title) || SIGN_IN_TITLE.test(window.title));
    if (byTitle) return byTitle.title || byTitle.processName;
    const labels = (s.observation?.elements ?? []).slice(0, 300).map((element) => element.label).join(' ');
    return SIGN_IN_WALL.test(labels) ? (s.focus?.title || '当前窗口') : '';
  };
  return (entry: ConversationDesktopTool): ConversationDesktopTool => ({
    ...entry,
    run: async (args) => {
      const result = await entry.run(args);
      failuresInARow = toolOutputOk(result) ? 0 : failuresInARow + 1;
      const notes: string[] = [];
      const wall = findWall();
      if (wall && !warnedWalls.has(wall)) {
        warnedWalls.add(wall);
        notes.push(`【注意】「${wall}」在要求登录或激活。你没有这个软件的账号和密钥，也不能替用户登录或输入密钥。停下，不要再重试、关掉重开或换着点：告诉用户卡在这里，问用户是自己处理，还是换一个不用登录的办法（例如用记事本代替 Excel）。`);
      }
      if (failuresInARow >= FAILURES_BEFORE_STOP) {
        notes.push(`【注意】已经连续 ${failuresInARow} 步没成功。先停下来，告诉用户做到哪一步、卡在哪里，问要不要换个办法；不要再用同样的方法重试。`);
      }
      if (!notes.length) return result;
      const tail = `\n${notes.join('\n')}`;
      return { ...result, ...(result.compact ? { compact: `${result.compact}${tail}` } : {}), content: `${result.content}${tail}`, stopAndAsk: true };
    },
  });
}
