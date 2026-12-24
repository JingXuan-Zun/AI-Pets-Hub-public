import { desktopPetShellRuntime } from '../../desktopShellRuntime';
import { computerControl, TEST_MODE_NOTE } from '../../platform-capabilities/computerControlTypes';
import { observeLoopWindows } from '../loop/observationTiers';
import { resolveLoopWindow } from '../loop/loopExecutor';
import type { ConversationTool } from './conversationToolContract';

// "最小化""浏览器放左半边""显示桌面""一直放在最前面" (12-25). Most of it was written long ago
// (electron/appLauncher/windowControlOperation.cjs) and never given to her, so she dragged title
// bars. Nothing here changes data: no card.

const STATES: Record<string, { label: string; request: { snap?: string; state?: string } }> = {
  bottom: { label: '放到下半边', request: { snap: 'bottom', state: 'normal' } },
  bottom_left: { label: '放到左下角', request: { snap: 'bottom-left', state: 'normal' } },
  bottom_right: { label: '放到右下角', request: { snap: 'bottom-right', state: 'normal' } },
  center: { label: '放到中间', request: { snap: 'center', state: 'normal' } },
  left: { label: '放到左半边', request: { snap: 'left', state: 'normal' } },
  maximize: { label: '最大化', request: { state: 'maximized' } },
  minimize: { label: '最小化', request: { state: 'minimized' } },
  restore: { label: '还原', request: { state: 'normal' } },
  right: { label: '放到右半边', request: { snap: 'right', state: 'normal' } },
  top: { label: '放到上半边', request: { snap: 'top', state: 'normal' } },
  top_left: { label: '放到左上角', request: { snap: 'top-left', state: 'normal' } },
  top_right: { label: '放到右上角', request: { snap: 'top-right', state: 'normal' } },
};
const TOP_LABELS: Record<string, string> = { not_on_top: '不再置顶', on_top: '一直放在最前面' };
const ALL_LABELS: Record<string, string> = { restore_all: '把刚才最小化的窗口都恢复', show_desktop: '显示桌面' };
export const WINDOW_ARRANGE_ACTIONS = [...Object.keys(STATES), ...Object.keys(TOP_LABELS), ...Object.keys(ALL_LABELS)];

export function windowArrangeLabel(action: string) {
  return STATES[action]?.label ?? TOP_LABELS[action] ?? ALL_LABELS[action] ?? '';
}

const str = (args: Record<string, unknown>, key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : typeof args[key] === 'number' ? String(args[key]) : '');

/** The window she means: by name, or the front one that is not hers ("这个窗口" while they talk). */
async function findWindow(query: string): Promise<{ hwnd: number; title: string } | string> {
  if (query) {
    const { windows } = await observeLoopWindows();
    const found = resolveLoopWindow(query, windows);
    return found ? { hwnd: found.hwnd, title: found.title } : `没找到叫「${query}」的窗口。开着的：${windows.map((window) => window.title).filter(Boolean).slice(0, 15).join('、') || '没有'}。`;
  }
  const front = await computerControl({ action: 'front', kind: 'window' });
  return front.ok && front.hwnd ? { hwnd: front.hwnd, title: front.title ?? '' } : '现在没有打开的窗口。';
}

export const conversationWindowArrangeTool: ConversationTool = {
  changesState: () => true,
  confirmation: () => null,
  definition: {
    function: {
      description: [
        '摆放窗口：minimize 最小化、maximize 最大化、restore 还原大小、left / right / top / bottom 占半边屏幕、top_left 等占一个角（四分之一）、center 放中间；on_top 一直放在最前面（置顶）、not_on_top 取消置顶；show_desktop 把所有窗口最小化看桌面、restore_all 把刚才最小化的都恢复。',
        '“浏览器放左边，记事本放右边”就调用两次。screen 写放到哪块屏幕（“副屏”“主屏”或 1、2），不写就留在原来的屏幕。只是换个位置、大小不变用 move_window。关窗口用 close_window。',
      ].join(''),
      name: 'arrange_window',
      parameters: {
        properties: {
          action: { enum: WINDOW_ARRANGE_ACTIONS, type: 'string' },
          screen: { description: '可选：“主屏”“副屏”、1、2…', type: 'string' },
          window: { description: '窗口标题或程序名，例如“记事本”；不写就是用户最前面的那个窗口（show_desktop、restore_all 不用写）', type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  sequential: true,
  run: async (_runtime, args) => {
    const action = str(args, 'action');
    if (!windowArrangeLabel(action)) return `不支持的 action “${action}”，只能是 ${WINDOW_ARRANGE_ACTIONS.join('、')}。`;
    if (action === 'show_desktop' || action === 'restore_all') {
      const result = await computerControl({ action, kind: 'window' });
      if (!result.ok) return result.error === 'nothing-hidden' ? '没有刚才由我最小化的窗口可以恢复。' : `失败：${result.error ?? '窗口没有动'}`;
      if (result.dryRun) return `${windowArrangeLabel(action)}：${result.count} 个窗口。${TEST_MODE_NOTE}`;
      if (result.already) return '本来就没有开着的窗口，桌面已经露出来了。';
      return `${action === 'show_desktop' ? `已最小化 ${result.count} 个窗口，桌面露出来了；想恢复就说“窗口都恢复”` : `已恢复 ${result.count} 个窗口`}。${result.left?.length ? `这几个没动：${result.left.join('、')}（可能是管理员身份开的）。` : ''}`;
    }
    const target = await findWindow(str(args, 'window'));
    if (typeof target === 'string') return `失败：${target}`;
    if (TOP_LABELS[action]) {
      const result = await computerControl({ action: action as 'on_top', hwnd: target.hwnd, kind: 'window' });
      if (result.ok) return `「${target.title}」${action === 'on_top' ? '现在一直在最前面；不要了就说“取消置顶”' : '不再置顶了'}。`;
      return `失败：${result.error === 'refused' ? `「${target.title}」不让改（可能是管理员身份开的）` : result.error ?? '没有改成'}。`;
    }
    const screen = str(args, 'screen');
    const { request } = STATES[action];
    const result = await desktopPetShellRuntime.controlWindow({ ...request, fallbackToActiveWindow: false, hwnd: target.hwnd, ...(screen ? { screen, targetDisplay: screen } : {}) }) as { afterState?: string; controlled?: boolean; error?: string; ok?: boolean; reason?: string };
    if (!result?.ok) return `失败：${result?.error ?? result?.reason ?? '窗口没有动'}`;
    // Read back: the state Windows reports, not the one asked for.
    if (request.state && request.state !== 'normal' && result.afterState && result.afterState !== request.state) return `「${target.title}」没有变成${windowArrangeLabel(action)}，现在是 ${result.afterState}。`;
    return `「${target.title}」已${windowArrangeLabel(action)}${screen ? `（${screen}）` : ''}。`;
  },
};
