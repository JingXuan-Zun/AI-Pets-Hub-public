import { desktopPetShellRuntime } from '../../desktopShellRuntime';
import { namesBySound, namesInside, oneNameBySound } from '../appNameBySound';
import { executeDesktopInputWithFocusRetry } from '../desktopTools/desktopInputFocusRetry';
import { type LoopElement } from './elementMarks';
import { type LoopAction } from './loopActions';
import { observeLoopWindows, type LoopWindow } from './observationTiers';
import { noteOwnInput, waitForUserToPause } from './userInputYield';

export interface LoopActionOutcome {
  detail: string;
  focusWindow?: LoopWindow | null;
  ok: boolean;
}

const OWN_WINDOW = /^(?:AI Pets Hub|AI Desktop Pet)\b/iu;
const FOCUS_SETTLE_MS = 250;
const LAUNCH_POLL_MS = 700;
const LAUNCH_WAIT_MS = 12_000;

const sleep = (ms: number) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); });

function normalize(value: string) {
  return value.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
}

/** Finds a window by hwnd, exact title, or title/process substring; never the pet's own windows. */
export function resolveLoopWindow(query: string, windows: LoopWindow[]) {
  const candidates = windows.filter((window) => !OWN_WINDOW.test(window.title));
  const hwnd = Number(query);
  if (Number.isInteger(hwnd) && hwnd > 0) return candidates.find((window) => window.hwnd === hwnd) ?? null;
  const wanted = normalize(query);
  if (!wanted) return null;
  return candidates.find((window) => normalize(window.title) === wanted)
    ?? candidates.find((window) => normalize(window.title).includes(wanted) || normalize(window.processName) === wanted)
    ?? candidates.find((window) => wanted.includes(normalize(window.title)) && normalize(window.title).length >= 2)
    ?? candidates.find((window) => normalize(window.processName).includes(wanted))
    ?? null;
}

function inputError(result: unknown) {
  const record = (result ?? {}) as { error?: unknown; ok?: unknown; reason?: unknown };
  if (record.ok !== false) return null;
  return String(record.error ?? record.reason ?? '输入执行失败');
}

async function bringToFront(window: LoopWindow) {
  if (!(window.hwnd > 0)) return; // whole-screen observation: nothing to focus
  try {
    await desktopPetShellRuntime.focusWindow({ hwnd: window.hwnd, pid: window.pid ?? undefined } as never);
  } catch {
    // The input guard reports a foreground problem if focusing did not work.
  }
  await sleep(FOCUS_SETTLE_MS);
}

async function sendInput(window: LoopWindow, request: Record<string, unknown>) {
  // The real mouse / keyboard: wait while the user is using them (userInputYield.ts).
  await waitForUserToPause();
  noteOwnInput();
  const result = await executeDesktopInputWithFocusRetry({
    ...request,
    ...(window.hwnd > 0 ? { expectedForegroundHwnd: window.hwnd } : {}),
    ...(window.pid ? { expectedForegroundPid: window.pid } : {}),
  });
  noteOwnInput();
  return inputError(result);
}

// 12-09 (user): she should not take over the user's mouse. A control read through UI Automation
// is pressed / focused through it directly: no pointer, no foreground needed for a press. Only a
// control whose box holds the element's centre may match (strictPoint), so nothing else is hit.
// A press that only got focus or scroll is not a click: the real click follows.
const PRESS_ROLES = new Set(['按钮', '勾选框', '下拉框', '链接', '列表项', '菜单项', '单选项', '标签页', '树节点']);
const PRESSED = new Set(['invoke', 'select', 'toggle', 'expand']);

async function invokeWithoutMouse(window: LoopWindow, element: LoopElement, uiAction: 'auto' | 'focus') {
  if (element.source !== 'uia' || !(window.hwnd > 0)) return false;
  try {
    const result = await desktopPetShellRuntime.invokeWindowUi({
      hwnd: window.hwnd, limit: 250, maxDepth: 8, strictPoint: true, targetText: element.label || undefined, uiAction, x: element.center.x, y: element.center.y,
    } as never) as { invoked?: boolean; ok?: boolean; resolvedAction?: string } | null;
    if (!result?.ok || !result.invoked) return false;
    return uiAction === 'focus' ? result.resolvedAction === 'focus' : PRESSED.has(result.resolvedAction ?? '');
  } catch {
    return false;
  }
}

/** Pressed through UI Automation (the user's mouse untouched), or false to click for real. */
export async function pressWithoutMouse(window: LoopWindow, element: LoopElement) {
  return PRESS_ROLES.has(element.role) ? invokeWithoutMouse(window, element, 'auto') : false;
}

async function launchApp(name: string): Promise<LoopActionOutcome> {
  const before = new Set((await observeLoopWindows()).windows.map((window) => window.hwnd));
  let launched = await desktopPetShellRuntime.launchLocalApp({ query: name });
  // Nothing is called that: the name may have been misheard (appNameBySound.ts).
  let heardAs = '';
  if (launched?.status === 'not-found' && launched.names?.length) {
    const meant = oneNameBySound(name, launched.names);
    if (meant) {
      heardAs = `没有叫「${name}」的，按读音打开的是「${meant}」。`;
      launched = await desktopPetShellRuntime.launchLocalApp({ query: meant });
    } else {
      const near = namesBySound(name, launched.names).map((found) => `「${found.name}」`);
      return { detail: near.length
        ? `启动失败：没有叫「${name}」的。读音相近的有${near.join('、')}。下一步：用户说的是其中一个就用那个名字再启动，拿不准就问用户。`
        : `启动失败：这台电脑上没有叫「${name}」的软件，读音相近的也没有${namesInside(name, launched.names).map((part) => `（装着「${part}」，是另一个软件）`).join('')}。下一步：换个叫法（中文名、英文名）只再试一次；还没有就告诉用户没找到，可能没装，不要去翻文件夹，也不要拿别的软件代替。`, ok: false };
    }
  }
  const appName = launched?.app?.name?.trim() || name;
  // The launcher already found (or brought forward) its window: that one, not another window with
  // the same words in its title (her own browser is also “… - Google Chrome”).
  const foundHwnd = launched?.verification?.ok ? launched.verification.window?.hwnd : undefined;
  // Launchers often return before their window exists; poll for a new matching window.
  const deadline = Date.now() + LAUNCH_WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(LAUNCH_POLL_MS);
    const { windows } = await observeLoopWindows();
    const match = (foundHwnd ? windows.find((window) => window.hwnd === foundHwnd) : undefined)
      ?? resolveLoopWindow(appName, windows.filter((window) => !before.has(window.hwnd)))
      ?? resolveLoopWindow(name, windows.filter((window) => !before.has(window.hwnd)))
      ?? resolveLoopWindow(appName, windows);
    if (match?.box) return { detail: `${heardAs}已启动，窗口「${match.title}」出现。`, focusWindow: match, ok: true };
  }
  return launched?.action === 'failed'
    ? { detail: `启动失败：${launched.error ?? '没有找到应用'}`, ok: false }
    : { detail: `${heardAs}已请求启动「${appName}」，${LAUNCH_WAIT_MS / 1000} 秒内没有看到它的窗口（可能在托盘或仍在加载）。`, ok: true };
}

/**
 * Runs one actuating action. Element actions only accept ids from the current observation,
 * so the click point always comes from a box read moments ago in that same window.
 */
export async function executeLoopAction(action: LoopAction, context: {
  elements: LoopElement[];
  focus: LoopWindow | null;
  windows: LoopWindow[];
}): Promise<LoopActionOutcome> {
  const element = 'element' in action && action.element
    ? context.elements.find((candidate) => candidate.id === action.element) ?? null
    : null;
  switch (action.action) {
    case 'launch_app':
      return launchApp(action.name);
    case 'focus_window': {
      const window = resolveLoopWindow(action.window, context.windows);
      if (!window) return { detail: `没有找到窗口「${action.window}」。`, ok: false };
      await bringToFront(window);
      return { detail: `已切换到「${window.title}」。`, focusWindow: window, ok: true };
    }
    case 'click':
    case 'double_click':
    case 'right_click': {
      if (!context.focus) return { detail: '当前没有目标窗口，先 observe 一个窗口。', ok: false };
      if (!element) return { detail: `清单里没有编号 [${action.element}]。`, ok: false };
      if (!element.enabled) return { detail: `[${element.id}]「${element.label}」当前不可用。`, ok: false };
      if (action.action === 'click' && await pressWithoutMouse(context.focus, element)) {
        return { detail: `已点击「${element.label}」（直接按下，没有动鼠标）。`, ok: true };
      }
      await bringToFront(context.focus);
      const error = await sendInput(context.focus, { action: action.action, coordinateSpace: 'native-screen', x: element.center.x, y: element.center.y });
      return error ? { detail: `点击失败：${error}`, ok: false } : { detail: `已${action.action === 'click' ? '点击' : action.action === 'double_click' ? '双击' : '右键'}「${element.label}」。`, ok: true };
    }
    case 'type_text': {
      if (!context.focus) return { detail: '当前没有目标窗口，先 observe 一个窗口。', ok: false };
      await bringToFront(context.focus);
      if (action.element) {
        if (!element) return { detail: `清单里没有编号 [${action.element}]。`, ok: false };
        // An input box read through UI Automation gets the caret directly; the keyboard types.
        const focused = element.role === '输入框' && await invokeWithoutMouse(context.focus, element, 'focus');
        if (!focused) {
          const clickError = await sendInput(context.focus, { action: 'click', coordinateSpace: 'native-screen', x: element.center.x, y: element.center.y });
          if (clickError) return { detail: `点击输入框失败：${clickError}`, ok: false };
        }
      }
      const error = await sendInput(context.focus, { action: 'type_text', text: action.text });
      return error ? { detail: `输入失败：${error}`, ok: false } : { detail: `已输入 ${action.text.length} 个字符。`, ok: true };
    }
    case 'press_keys': {
      if (!context.focus) return { detail: '当前没有目标窗口，先 observe 一个窗口。', ok: false };
      await bringToFront(context.focus);
      const error = await sendInput(context.focus, { action: 'send_keys', keys: action.keys });
      return error ? { detail: `按键失败：${error}`, ok: false } : { detail: `已按下 ${action.keys}。`, ok: true };
    }
    default:
      return { detail: `${action.action} 不是执行类动作。`, ok: false };
  }
}
