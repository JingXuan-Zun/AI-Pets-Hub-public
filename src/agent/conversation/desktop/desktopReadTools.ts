import { resolveLoopWindow } from '../../loop/loopExecutor';
import { formatLoopWindows } from '../../loop/loopPrompt';
import { compareLoopState } from '../../loop/loopVerification';
import { followReplacedWindow, type DesktopSession } from './desktopSession';
import { OWN_WINDOW, text, tool, type ConversationDesktopTool } from './desktopToolTypes';

// Seeing: the open windows, one window as a numbered list, a screenshot, and waiting for a change.

const SCREEN_QUERY = /^(?:屏幕|整个屏幕|全屏|桌面|screen)$/iu;

export function createDesktopReadTools(s: DesktopSession): ConversationDesktopTool[] {
  return [
    tool('list_windows', '列出电脑上打开的窗口（标题、进程、是否最小化）和前台窗口。操作电脑前先用它或 read_window 了解现状。', {}, [], async () => {
      await s.refreshWindows();
      return { compact: `（看过窗口列表，${s.windows.length} 个窗口）`, content: formatLoopWindows(s.windows, s.active) };
    }),
    tool('read_window', [
      '读取一个窗口的界面：按钮、输入框、列表项、文字，每个带编号和屏幕坐标。之后的点击、输入、拖动用这些编号。',
      'window 写窗口标题、进程名或 hwnd；写“屏幕”读取整个主屏幕的文字。',
      '每次操作后都会自动返回最新清单，不需要重复读取。编号只在最新一次清单里有效。',
    ].join(''), { window: { description: '窗口标题、进程名、hwnd，或“屏幕”', type: 'string' } }, ['window'], async (args) => {
      const query = text(args, 'window');
      if (!query) return { content: '需要 window。' };
      if (SCREEN_QUERY.test(query)) {
        const current = await s.observe({ box: null, hwnd: 0, pid: null, processName: 'screen', title: '整个屏幕' });
        return { compact: s.compactObservation(current), content: s.formatObservation(current) };
      }
      await s.refreshWindows();
      const window = resolveLoopWindow(query, s.windows);
      if (!window) return { content: `没有找到窗口「${query}」。用 list_windows 看看有哪些，或 launch_app 打开它。`, ok: false };
      const current = await s.observe(window);
      return { compact: s.compactObservation(current), content: s.formatObservation(current) };
    }),
    ...(s.deps.look ? [tool('look', '用视觉模型看当前窗口的截图（慢，几秒）。只在清单里找不到目标、目标是纯图标、或需要理解画面内容时用。找到的图标会加进清单并给出编号。', {
      question: { description: '想知道什么，例如“设置按钮（齿轮图标）在哪”', type: 'string' },
    }, ['question'], async (args) => {
      const question = text(args, 'question');
      await s.ensureWindows();
      if (!s.observation) {
        const fallback = s.active && !OWN_WINDOW.test(s.active.title) && s.active.box ? s.active : null;
        await s.observe(fallback ?? { box: null, hwnd: 0, pid: null, processName: 'screen', title: '整个屏幕' });
      }
      const current = s.observation;
      if (!current || !s.deps.look) return { content: '现在没有可以查看的窗口。' };
      const seen = await s.deps.look(current, question)
        .catch((error: unknown) => ({ answer: `视觉查看失败：${error instanceof Error ? error.message : String(error)}`, elements: current.elements }));
      s.observation = { ...current, elements: seen.elements };
      return { compact: `（看过画面）${seen.answer.slice(0, 120)}`, content: seen.answer };
    })] : []),
  ];
}

export function createDesktopWaitTool(s: DesktopSession): ConversationDesktopTool {
  return tool('wait', '等待加载、启动或窗口出现（1-10 秒）。until 写要等的窗口标题或文字，出现就提前结束。返回等待后的变化和新清单。', {
    seconds: { description: '1-10', type: 'number' },
    until: { description: '要等的窗口标题或文字（可选）', type: 'string' },
  }, [], async (args) => {
    const seconds = Math.min(10, Math.max(1, Math.round(Number(args.seconds) || 2)));
    const until = text(args, 'until').normalize('NFKC').toLowerCase();
    await s.ensureWindows();
    const before = s.snapshot();
    const known = new Set(s.windows.map((window) => window.hwnd));
    // A launcher like WeGame goes from sign-in to its main page inside the same window: no new
    // window, same title. Waiting only for those made every wait run its full length
    // (2026-11-08). Now the window's contents are read too, and a change ends the wait.
    const watched = s.focus ?? (s.active && !OWN_WINDOW.test(s.active.title) ? s.active : null);
    const firstLabels = watched && s.observation?.window.hwnd === watched.hwnd
      ? s.observation.elements.map((element) => element.label).join('\n')
      : null;
    // Real time decides (reading the window takes time too); the count caps it either way.
    const deadline = Date.now() + seconds * 1000;
    for (let round = 0; round < seconds && Date.now() < deadline; round += 1) {
      await s.deps.sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
      await s.refreshWindows();
      if (until && s.windows.some((window) => `${window.title} ${window.processName}`.toLowerCase().includes(until))) break;
      if (s.windows.some((window) => !known.has(window.hwnd) && !OWN_WINDOW.test(window.title))) break;
      const live = watched ? s.windows.find((window) => window.hwnd === watched.hwnd) : null;
      if (live && live.title !== watched?.title) break;
      if (live && (until || firstLabels !== null)) {
        const seen = await s.deps.observeElements(live);
        const labels = seen.elements.map((element) => element.label).join('\n');
        if (until && labels.normalize('NFKC').toLowerCase().includes(until)) break;
        if (!until && firstLabels !== null && labels !== firstLabels && seen.elements.length > 0) break;
      }
    }
    s.focus = followReplacedWindow(s.focus, s.windows, s.active);
    const current = s.focus ? await s.observe(s.focus) : null;
    const change = compareLoopState({ after: s.snapshot(), before }).summary;
    return current
      ? { compact: `等待后：${change}\n${s.compactObservation(current)}`, content: `等待后：${change}\n${s.formatObservation(current)}` }
      : { content: `等待后：${change}` };
  });
}
