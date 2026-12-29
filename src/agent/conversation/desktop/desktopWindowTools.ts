import type { LoopAction } from '../../loop/loopActions';
import { resolveLoopWindow } from '../../loop/loopExecutor';
import { formatLoopWindows } from '../../loop/loopPrompt';
import type { LoopWindow } from '../../loop/observationTiers';
import { SETTLE_MS, type DesktopSession } from './desktopSession';
import { OWN_WINDOW, text, tool, type ConversationDesktopTool } from './desktopToolTypes';

// Whole programs and windows: open, bring forward, close.

/** After closing a window: look every so often and go on as soon as it is gone. */
const CLOSE_POLL_MS = 150;
// A browser window holds many pages: "关闭当前窗口 / 这个网页" there usually means one tab, and
// closing the whole window loses every tab (user, 2026-11-01).
const BROWSER_PROCESS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|360se|360chrome|qqbrowser|sogouexplorer|2345explorer|liebao|iexplore)(?:\.exe)?$/iu;
const isBrowserWindow = (window: LoopWindow) => BROWSER_PROCESS.test(window.processName ?? '');

export function createDesktopWindowTools(s: DesktopSession): ConversationDesktopTool[] {
  return [
    tool('launch_app', '启动电脑上的应用，已经开着就切到它。返回它的窗口和界面清单。用户说“打开浏览器”“打开我常用的 / 默认的浏览器”就用它，name 写“浏览器”：会打开用户电脑设的默认浏览器，不用先查是哪个。', {
      name: { description: '应用名，例如“QQ音乐”“记事本”。用户是用嘴说的、名字看着不对时也直接写来试：找不到会按读音找电脑上装的，不用先查装了什么', type: 'string' },
    }, ['name'], async (args) => {
      const name = text(args, 'name');
      if (!name) return { content: '需要 name。' };
      const key = name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
      if (s.launched.has(key)) return { content: '这次已经启动过它了；它可能在托盘或还在加载。用 wait 等窗口出现，或 list_windows 看看。' };
      const action: LoopAction = { action: 'launch_app', name };
      const refusal = await s.authorize(action, undefined);
      if (refusal) return s.refused(refusal);
      await s.ensureWindows();
      const outcome = await s.deps.executeLoop(action, s.context([]));
      if (outcome.ok) s.launched.add(key);
      return s.afterAction(action, outcome);
    }),
    tool('open_url', '用默认浏览器打开网址。搜索东西时直接打开搜索结果页最快，例如 https://www.bing.com/search?q=关键词，比在浏览器里点输入框、打字、回车稳得多。返回打开后的浏览器窗口清单。', {
      url: { description: '完整网址，以 http:// 或 https:// 开头', type: 'string' },
    }, ['url'], async (args) => {
      const url = text(args, 'url');
      if (!/^https?:\/\//iu.test(url)) return { content: '需要以 http:// 或 https:// 开头的完整网址。' };
      const action: LoopAction = { action: 'launch_app', name: url };
      // 12-08 (user): opening a page changes nothing on the computer, like opening an app: no question.
      const refusal = await s.authorize(action, undefined, { reason: '打开网页', risk: 'free' });
      if (refusal) return s.refused(refusal);
      const error = await s.deps.openUrl(url);
      if (error) return { content: `打开失败：${error}` };
      await s.deps.sleep(1500);
      const opened = await s.deps.observeWindows();
      const browser = opened.active && !OWN_WINDOW.test(opened.active.title) ? opened.active : null;
      return s.afterAction({ action: 'focus_window', window: url }, { detail: `已在浏览器打开 ${url.length > 80 ? `${url.slice(0, 80)}…` : url}。`, focusWindow: browser, ok: true });
    }),
    tool('focus_window', '把一个已经打开的窗口切到前台，并返回它的界面清单。', {
      window: { description: '窗口标题、进程名或 hwnd', type: 'string' },
    }, ['window'], async (args) => {
      const query = text(args, 'window');
      const action: LoopAction = { action: 'focus_window', window: query };
      const refusal = await s.authorize(action, undefined);
      if (refusal) return s.refused(refusal);
      await s.refreshWindows();
      return s.afterAction(action, await s.deps.executeLoop(action, s.context([])));
    }),
    tool('close_tab', '关闭浏览器里当前的标签页（Ctrl+W），浏览器和其他标签页都留着。前台是浏览器、用户说“关掉这个网页 / 这个页面 / 当前窗口 / 这个视频”时用这个。', {
      window: { description: '浏览器窗口的标题、进程名或 hwnd；不写就用前台的浏览器', type: 'string' },
    }, [], async (args) => {
      await s.refreshWindows();
      const query = text(args, 'window');
      const target = query ? resolveLoopWindow(query, s.windows) : s.active && isBrowserWindow(s.active) ? s.active : s.windows.find(isBrowserWindow) ?? null;
      if (!target) return { content: '没有找到浏览器窗口。先用 list_windows 看看。' };
      if (!isBrowserWindow(target)) return { content: `「${target.title}」不是浏览器，没有标签页。要关掉整个窗口用 close_window。` };
      const action: LoopAction = { action: 'press_keys', keys: '^w' };
      const refusal = await s.authorize(action, undefined, { reason: '关闭浏览器当前标签页', risk: 'scope' });
      if (refusal) return s.refused(refusal);
      const focusAction: LoopAction = { action: 'focus_window', window: String(target.hwnd) };
      s.focus = (await s.deps.executeLoop(focusAction, s.context([]))).focusWindow ?? target;
      return s.afterAction(action, await s.deps.executeLoop(action, s.context([])));
    }),
    // Closing went focus → Alt+F4, which failed whenever Windows refused to bring the window
    // forward (rounds of retries). The close request goes to the window directly instead; the
    // app still asks to save unsaved work, so it is as safe as the user clicking ×.
    // Closing a program always asks first (“关闭程序等操作仍会单独询问”, also after
    // “今天都允许”): the user may have meant something else, and a program in
    // the tray may go with it. A browser asks in its own words: every tab goes with it.
    tool('close_window', '关闭整个窗口（相当于点它的 ×），每次都会先问用户。浏览器要关的通常只是当前标签页，用 close_tab；只有用户明确说“关掉浏览器 / 整个浏览器 / 所有网页”才用这个关浏览器，拿不准就先问用户是关当前网页还是整个浏览器。用户说“把 QQ / 微信关了”时，可能是指桌宠里的 QQ / 微信连接（settings.find 能找到），也可能是电脑上的程序：说不清就先问是哪一个。有没保存的内容时应用会自己弹出“是否保存”。', {
      window: { description: '窗口标题、进程名或 hwnd，来自 list_windows', type: 'string' },
    }, ['window'], async (args) => {
      const query = text(args, 'window');
      await s.refreshWindows();
      const target = resolveLoopWindow(query, s.windows);
      if (!target) return { content: `没有找到窗口「${query}」。先用 list_windows 看看。`, ok: false };
      const action: LoopAction = { action: 'focus_window', window: query };
      const refusal = isBrowserWindow(target)
        ? await s.authorize(action, undefined, { reason: '浏览器里所有标签页都会关掉', risk: 'confirm', title: `关掉整个浏览器「${target.title || target.processName}」` })
        : await s.authorize(action, undefined, { reason: '关掉程序，没保存的内容可能会丢', risk: 'confirm', title: `关闭「${target.title || target.processName}」` });
      if (refusal) return s.refused(refusal);
      const error = await s.deps.closeWindow(target);
      // Gone at once most of the time: no fixed wait (a 'save?' dialog keeps it open the full time).
      let stillOpen = true;
      for (let waited = 0; waited < SETTLE_MS && stillOpen; waited += CLOSE_POLL_MS) {
        await s.deps.sleep(CLOSE_POLL_MS);
        await s.refreshWindows();
        stillOpen = s.windows.some((window) => window.hwnd === target.hwnd);
      }
      if (error && stillOpen) return { content: `关闭「${target.title}」失败：${error}` };
      const prompt = stillOpen ? '窗口还在，可能弹出了“是否保存”之类的对话框：先 list_windows / read_window 看一下，再问用户要不要保存。' : '';
      return { content: `已请求关闭「${target.title}」。${stillOpen ? prompt : '窗口已关闭。'}
${formatLoopWindows(s.windows, s.active)}` };
    }),
  ];
}
