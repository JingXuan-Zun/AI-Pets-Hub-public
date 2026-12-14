import { desktopPetShellRuntime } from '../../desktopShellRuntime';
import { resolveVisionModelSettings } from '../../visionModelSettings';
import type { PetConfig } from '../../types';
import { executeDesktopInputWithFocusRetry, setElevatedInputApprover } from '../desktopTools/desktopInputFocusRetry';
import { noteOwnInput, waitForUserToPause } from '../loop/userInputYield';
import { formatElementMarks, type LoopElement } from '../loop/elementMarks';
import { type LoopAction } from '../loop/loopActions';
import {
  classifyLoopActionRisk,
  createActionApprovalRequest,
  createTaskScopeApprovalRequest,
  type LoopActionRisk,
} from '../loop/loopApproval';
import { executeLoopAction, resolveLoopWindow, type LoopActionOutcome } from '../loop/loopExecutor';
import { formatLoopWindows } from '../loop/loopPrompt';
import { compareLoopState } from '../loop/loopVerification';
import { lookAtLoopWindow } from '../loop/loopVision';
import { FAILURES_BEFORE_STOP, SIGN_IN_TITLE, SIGN_IN_WALL } from './desktopDeadEnds';
import { toolOutputOk } from './conversationTools';
import {
  observeLoopScreen,
  observeLoopWindowElements,
  observeLoopWindows,
  type LoopWindow,
  type LoopWindowObservation,
} from '../loop/observationTiers';
import type { ConversationToolDefinition } from './conversationToolTypes';
import {
  formatGoalVerification,
  GOAL_CHECK_KINDS,
  parseGoalChecks,
  verifyGoalChecks,
  type GoalCheckReaders,
  type GoalVerification,
} from './conversationGoalCheck';

// Fine-grained desktop tools for the conversation loop. The model reads a window as a
// numbered element list, acts on an element id (or a screen point), and every action
// returns what changed plus the fresh list, so it can judge success without a separate
// verification layer. Reuses the desktop loop's observation tiers, executor and approval
// policy: one approval for operating the computer, typing/sending/deleting asked each time.

export interface DesktopToolDependencies {
  /** Asks the window to close (like its × button); resolves with an error message, or null. */
  closeWindow: (window: LoopWindow) => Promise<string | null>;
  executeLoop: (action: LoopAction, context: { elements: LoopElement[]; focus: LoopWindow | null; windows: LoopWindow[] }) => Promise<LoopActionOutcome>;
  focusWindow: (window: LoopWindow) => Promise<void>;
  /** Sends one raw input request; resolves with an error message, or null on success. */
  input: (request: Record<string, unknown>) => Promise<string | null>;
  /** Opens a URL in the default browser; resolves with an error message, or null. */
  openUrl: (url: string) => Promise<string | null>;
  look: ((observation: LoopWindowObservation, question: string) => Promise<{ answer: string; elements: LoopElement[] }>) | null;
  observeElements: (window: LoopWindow) => Promise<LoopWindowObservation>;
  observeScreen: () => Promise<LoopWindowObservation>;
  observeWindows: () => Promise<{ active: LoopWindow | null; windows: LoopWindow[] }>;
  sleep: (ms: number) => Promise<void>;
  /** What verify_goal reads besides windows: screens, files, her browser's tabs. */
  goalReaders: Pick<GoalCheckReaders, 'listBrowserPages' | 'listDisplays' | 'readFile'>;
}

export interface DesktopToolResult {
  /** Shorter form that replaces this result once a newer observation exists. */
  compact?: string;
  content: string;
  /** false: the step did not work (see ConversationToolOutput). */
  ok?: boolean;
  /** Stop and ask the user. */
  stopAndAsk?: boolean;
  /** verify_goal only: how the end state checked out. */
  verification?: GoalVerification;
}

export interface ConversationDesktopTool {
  /** The step changes something on the computer, so the task needs a final check (verify_goal). */
  changesState?: boolean;
  definition: ConversationToolDefinition;
  run: (args: Record<string, unknown>) => Promise<DesktopToolResult>;
}

// Desktop steps that change something; a task that used one ends with verify_goal.
const CHANGING_DESKTOP_TOOLS = new Set(['launch_app', 'open_url', 'close_tab', 'close_window', 'click', 'type_text', 'press_keys', 'drag']);

export interface ConversationDesktopSession {
  tools: ConversationDesktopTool[];
}

const SETTLE_MS = 600;
const MAX_ACTIONS = 40;
const MAX_DURATION_MS = 5 * 60_000;
const OWN_WINDOW = /^(?:AI Pets Hub|AI Desktop Pet)\b/iu;
const SCREEN_QUERY = /^(?:屏幕|整个屏幕|全屏|桌面|screen)$/iu;
const TRASH_LABEL = /(?:回收站|废纸篓|recycle|trash)/iu;
// A browser window holds many pages: "关闭当前窗口 / 这个网页" there usually means one tab, and
// closing the whole window loses every tab (user, 2026-11-01).
const BROWSER_PROCESS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|360se|360chrome|qqbrowser|sogouexplorer|2345explorer|liebao|iexplore)(?:\.exe)?$/iu;
const isBrowserWindow = (window: LoopWindow) => BROWSER_PROCESS.test(window.processName ?? '');
const NO_VISION_HINT = '（没有配置视觉模型，看不了画面：纯图标按钮可以改用快捷键、命令、清单里相邻文字的坐标，或请用户告诉你位置；必要时提醒用户可以在设置里配置一个视觉模型。）';

function defaultDependencies(settings: PetConfig['settings']): DesktopToolDependencies {
  const vision = resolveVisionModelSettings(settings);
  return {
    closeWindow: async (window) => {
      const result = (await desktopPetShellRuntime.closeWindow({ hwnd: window.hwnd, pid: window.pid ?? undefined }) ?? {}) as { closed?: unknown; error?: unknown; reason?: unknown };
      return result.closed ? null : String(result.error ?? result.reason ?? '没有关掉');
    },
    executeLoop: executeLoopAction,
    focusWindow: async (window) => {
      if (!(window.hwnd > 0)) return;
      try {
        await desktopPetShellRuntime.focusWindow({ hwnd: window.hwnd, pid: window.pid ?? undefined } as never);
      } catch {
        // The input guard reports it if the window did not come forward.
      }
      await new Promise((resolve) => { globalThis.setTimeout(resolve, 250); });
    },
    input: async (request) => {
      // The real mouse / keyboard: wait while the user is using them (userInputYield.ts).
      await waitForUserToPause();
      noteOwnInput();
      const result = (await executeDesktopInputWithFocusRetry(request) ?? {}) as { error?: unknown; ok?: unknown; reason?: unknown };
      noteOwnInput();
      return result.ok === false ? String(result.error ?? result.reason ?? '输入执行失败') : null;
    },
    look: !vision.disabled && vision.mode === 'dedicated-vision-model'
      ? (observation, question) => lookAtLoopWindow({ observation, question, settings })
      : null,
    openUrl: async (url) => {
      const result = (await desktopPetShellRuntime.openResource({ resourceType: 'url', url }) ?? {}) as { error?: unknown; ok?: unknown };
      return result.ok === false ? String(result.error ?? '打开失败') : null;
    },
    observeElements: observeLoopWindowElements,
    observeScreen: observeLoopScreen,
    observeWindows: observeLoopWindows,
    sleep: (ms) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); }),
    goalReaders: {
      listBrowserPages: async () => {
        try {
          const result = (await desktopPetShellRuntime.controlBrowser({ action: 'list_tabs', settings }) ?? {}) as { ok?: boolean; pages?: Array<{ title?: string; type?: string; url?: string }> };
          if (!result.ok || !Array.isArray(result.pages)) return null;
          return result.pages.filter((page) => !page.type || page.type === 'page').map((page) => ({ title: page.title ?? '', url: page.url ?? '' }));
        } catch {
          return null;
        }
      },
      listDisplays: async () => {
        const displays = await (typeof window === 'undefined' ? undefined : window.desktopPetShell?.listDisplays?.());
        return Array.isArray(displays) ? displays as Awaited<ReturnType<GoalCheckReaders['listDisplays']>> : [];
      },
      readFile: async (path) => {
        const read = (await desktopPetShellRuntime.readTextFile({ maxBytes: 200_000, path }) ?? {}) as { content?: string; ok?: boolean; text?: string };
        if (read.ok) return { ok: true, text: read.text ?? read.content ?? '' };
        const info = (await desktopPetShellRuntime.getPathInfo({ path }) ?? {}) as { exists?: boolean };
        return { exists: Boolean(info.exists), ok: false };
      },
    },
  };
}

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[], run: ConversationDesktopTool['run']): ConversationDesktopTool {
  return {
    definition: { function: { description, name, parameters: { properties, required, type: 'object' } }, type: 'function' },
    run,
  };
}

function text(args: Record<string, unknown>, key: string) {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

function inside(point: { x: number; y: number }, window: LoopWindow | null) {
  const box = window?.box;
  return Boolean(box && point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height);
}

/** The window a login/splash screen turned into keeps its title or process. */
function followReplacedWindow(focus: LoopWindow | null, windows: LoopWindow[], active: LoopWindow | null) {
  if (!focus || focus.hwnd === 0 || windows.some((window) => window.hwnd === focus.hwnd)) return focus;
  return windows.find((window) => window.title && window.title === focus.title && window.box)
    ?? windows.find((window) => window.processName && window.processName === focus.processName && window.box)
    ?? (active && !OWN_WINDOW.test(active.title) ? active : null);
}

export function createConversationDesktopSession(options: {
  dependencies?: Partial<DesktopToolDependencies>;
  goal: string;
  now?: () => number;
  requestApproval: (request: { detail: string; irreversible?: boolean; title: string }) => Promise<boolean>;
  settings: PetConfig['settings'];
}): ConversationDesktopSession {
  const deps: DesktopToolDependencies = { ...defaultDependencies(options.settings), ...options.dependencies };
  const now = options.now ?? Date.now;
  let active: LoopWindow | null = null;
  let windows: LoopWindow[] = [];
  let focus: LoopWindow | null = null;
  let observation: LoopWindowObservation | null = null;
  let scopeApproved = false;
  let denied = false;
  let previousAction: LoopAction | null = null;
  // The field she last typed into (its label): Enter after it may only sign in or search.
  let previousLabel: string | undefined;
  let actions = 0;
  let startedAt: number | null = null;
  let approvalWaitMs = 0;
  const launched = new Set<string>();

  const ensureWindows = async () => {
    if (!windows.length) ({ active, windows } = await deps.observeWindows());
  };
  const observe = async (window: LoopWindow) => {
    focus = window;
    observation = window.hwnd === 0 ? await deps.observeScreen() : await deps.observeElements(window);
    focus = observation.window;
    return observation;
  };
  const formatObservation = (current: LoopWindowObservation) => {
    const status = current.captureStatus === 'not-capturable'
      ? '窗口最小化或不可见，先 focus_window。'
      : current.ocrStatus !== 'ok' ? '文字识别不可用，只有控件信息。' : '';
    const list = current.elements.length ? formatElementMarks(current.elements) : `（没有读到元素，可能还在加载，wait 一下再读）${deps.look ? '' : NO_VISION_HINT}`;
    return [`窗口「${current.window.title || current.window.processName}」（${current.elements.length} 个元素${status ? `，${status}` : ''}）：`, list].join('\n');
  };
  const compactObservation = (current: LoopWindowObservation) => `（读过窗口「${current.window.title || current.window.processName}」，${current.elements.length} 个元素；编号以最新一次为准）`;

  const approve = async (request: { detail: string; irreversible?: boolean; title: string }) => {
    const asked = now();
    const granted = await options.requestApproval(request);
    approvalWaitMs += now() - asked;
    return granted;
  };
  // A window running as administrator (WeGame, some launchers) ignores normal input; the user
  // can let an elevated helper act for this conversation (Windows asks once more).
  setElevatedInputApprover(() => approve({
    detail: [
      '要操作的窗口是以管理员身份运行的（例如 WeGame），普通权限点不动它。',
      '同意后 Windows 会再弹一个确认框，点“是”即可。管理员助手只负责点击和输入，几分钟不用会自动关闭。',
    ].join('\n'),
    irreversible: false,
    title: '临时使用管理员权限操作这个窗口',
  }));
  // A refused or over-the-limit step did not happen; over the limit means: stop and ask.
  let refusalStops = false;
  const refused = (text: string): DesktopToolResult => ({ content: text, ok: false, ...(refusalStops ? { stopAndAsk: true } : {}) });
  /** Returns a refusal message, or null when the action may run. */
  const authorize = async (action: LoopAction, label: string | undefined, override?: { reason: string; risk: LoopActionRisk; soft?: boolean; title?: string }) => {
    refusalStops = false;
    if (denied) return '用户没有允许操作电脑。不要再尝试，直接告诉用户。';
    startedAt ??= now();
    refusalStops = true;
    if (actions >= MAX_ACTIONS) return `这次已经操作了 ${MAX_ACTIONS} 步，先停下，把进展告诉用户，问要不要继续。`;
    if (now() - startedAt - approvalWaitMs > MAX_DURATION_MS) return '这次操作超过 5 分钟了，先停下，把进展告诉用户。';
    refusalStops = false;
    const { reason, risk, soft } = override ?? classifyLoopActionRisk(action, { elementLabel: label, previousAction, previousLabel, windowProcessName: (focus as LoopWindow | null)?.processName });
    if (action.action === 'type_text') previousLabel = label;
    if (risk === 'confirm') {
      const request = override?.title
        ? { detail: `${override.title}\n原因：${reason}`, title: override.title }
        : { detail: createActionApprovalRequest(action, reason, label).detail, title: '' };
      // soft: "今天都允许" covers it; sending, deleting, paying and closing ask every time.
      if (!await approve({ detail: request.detail, irreversible: !soft, title: request.title || request.detail.split('\n')[0] })) return '用户拒绝了这一步，没有执行。换个方法，或问用户。';
      return null;
    }
    if (risk === 'scope' && !scopeApproved) {
      const request = createTaskScopeApprovalRequest(options.goal);
      if (!await approve({ detail: request.detail, irreversible: false, title: '让我操作你的电脑' })) {
        denied = true;
        return '用户没有允许操作电脑。不要再尝试，直接告诉用户。';
      }
      scopeApproved = true;
    }
    return null;
  };

  /** After an action: let the UI settle, re-read windows and the focused window, report the change. */
  const afterAction = async (action: LoopAction, outcome: LoopActionOutcome): Promise<DesktopToolResult> => {
    actions += 1;
    previousAction = action;
    if (outcome.focusWindow) focus = outcome.focusWindow;
    const before = { active, observation, windows };
    if (action.action !== 'launch_app') await deps.sleep(SETTLE_MS);
    ({ active, windows } = await deps.observeWindows());
    focus = followReplacedWindow(focus, windows, active);
    const current = focus ? await observe(focus) : null;
    if (!current) observation = null;
    const change = outcome.ok ? compareLoopState({ after: { active, observation, windows }, before }).summary : '';
    // A failed input is usually a dialog or another window in front; say which, so the model
    // deals with it instead of retrying the same click.
    const blocker = !outcome.ok && active && active.hwnd !== (focus as LoopWindow | null)?.hwnd && !OWN_WINDOW.test(active.title)
      ? `当前前台是「${active.title || active.processName}」，可能挡住了目标窗口：先处理它（例如关掉对话框），或 read_window 读它。`
      : '';
    const head = [`结果：${outcome.ok ? '' : '失败，'}${outcome.detail}`, change ? `变化：${change}` : '', blocker].filter(Boolean).join('\n');
    return current
      ? { compact: `${head}\n${compactObservation(current)}`, content: `${head}\n${formatObservation(current)}` }
      : { content: head };
  };

  /** "12" / "[12]" → element of the latest observation; "x,y" → native screen point. */
  const resolveTarget = (raw: string): { element?: LoopElement; error?: string; point?: { x: number; y: number } } => {
    const id = /^\s*[[#]?(\d+)\]?\s*$/u.exec(raw);
    if (id) {
      const element = (observation as LoopWindowObservation | null)?.elements.find((item) => item.id === Number(id[1]));
      if (!element) return { error: observation ? `最新清单里没有编号 [${id[1]}]，先 read_window。` : '还没有读过窗口，先 read_window 拿到编号。' };
      if (!element.enabled) return { error: `[${element.id}]「${element.label}」当前不可用。` };
      return { element, point: element.center };
    }
    const xy = /^\s*@?\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/u.exec(raw);
    if (xy) return { point: { x: Math.round(Number(xy[1])), y: Math.round(Number(xy[2])) } };
    return { error: `看不懂位置「${raw}」：写元素编号（如 12）或屏幕坐标（如 "640,360"）。` };
  };
  const guardFor = (...points: Array<{ x: number; y: number }>) => (focus && focus.hwnd > 0 && points.every((point) => inside(point, focus))
    ? { expectedForegroundHwnd: focus.hwnd, ...(focus.pid ? { expectedForegroundPid: focus.pid } : {}) }
    : {});

  const targetProperty = (what: string) => ({ description: `${what}：最新清单里的元素编号（如 12），或屏幕坐标 "x,y"（清单每行的 @x,y 就是坐标）`, type: 'string' });

  const tools: ConversationDesktopTool[] = [
    tool('list_windows', '列出电脑上打开的窗口（标题、进程、是否最小化）和前台窗口。操作电脑前先用它或 read_window 了解现状。', {}, [], async () => {
      ({ active, windows } = await deps.observeWindows());
      return { compact: `（看过窗口列表，${windows.length} 个窗口）`, content: formatLoopWindows(windows, active) };
    }),
    tool('read_window', [
      '读取一个窗口的界面：按钮、输入框、列表项、文字，每个带编号和屏幕坐标。之后的点击、输入、拖动用这些编号。',
      'window 写窗口标题、进程名或 hwnd；写“屏幕”读取整个主屏幕的文字。',
      '每次操作后都会自动返回最新清单，不需要重复读取。编号只在最新一次清单里有效。',
    ].join(''), { window: { description: '窗口标题、进程名、hwnd，或“屏幕”', type: 'string' } }, ['window'], async (args) => {
      const query = text(args, 'window');
      if (!query) return { content: '需要 window。' };
      if (SCREEN_QUERY.test(query)) {
        const current = await observe({ box: null, hwnd: 0, pid: null, processName: 'screen', title: '整个屏幕' });
        return { compact: compactObservation(current), content: formatObservation(current) };
      }
      ({ active, windows } = await deps.observeWindows());
      const window = resolveLoopWindow(query, windows);
      if (!window) return { content: `没有找到窗口「${query}」。用 list_windows 看看有哪些，或 launch_app 打开它。`, ok: false };
      const current = await observe(window);
      return { compact: compactObservation(current), content: formatObservation(current) };
    }),
    ...(deps.look ? [tool('look', '用视觉模型看当前窗口的截图（慢，几秒）。只在清单里找不到目标、目标是纯图标、或需要理解画面内容时用。找到的图标会加进清单并给出编号。', {
      question: { description: '想知道什么，例如“设置按钮（齿轮图标）在哪”', type: 'string' },
    }, ['question'], async (args) => {
      const question = text(args, 'question');
      await ensureWindows();
      if (!observation) {
        const fallback = active && !OWN_WINDOW.test(active.title) && active.box ? active : null;
        await observe(fallback ?? { box: null, hwnd: 0, pid: null, processName: 'screen', title: '整个屏幕' });
      }
      const current = observation as LoopWindowObservation | null;
      if (!current || !deps.look) return { content: '现在没有可以查看的窗口。' };
      const seen = await deps.look(current, question)
        .catch((error: unknown) => ({ answer: `视觉查看失败：${error instanceof Error ? error.message : String(error)}`, elements: current.elements }));
      observation = { ...current, elements: seen.elements };
      return { compact: `（看过画面）${seen.answer.slice(0, 120)}`, content: seen.answer };
    })] : []),
    tool('launch_app', '启动电脑上的应用（没有运行时）。启动后返回新出现的窗口和它的界面清单。', {
      name: { description: '应用名，例如“QQ音乐”“记事本”', type: 'string' },
    }, ['name'], async (args) => {
      const name = text(args, 'name');
      if (!name) return { content: '需要 name。' };
      const key = name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
      if (launched.has(key)) return { content: '这次已经启动过它了；它可能在托盘或还在加载。用 wait 等窗口出现，或 list_windows 看看。' };
      const action: LoopAction = { action: 'launch_app', name };
      const refusal = await authorize(action, undefined);
      if (refusal) return refused(refusal);
      await ensureWindows();
      const outcome = await deps.executeLoop(action, { elements: [], focus, windows });
      if (outcome.ok) launched.add(key);
      return afterAction(action, outcome);
    }),
    tool('open_url', '用默认浏览器打开网址。搜索东西时直接打开搜索结果页最快，例如 https://www.bing.com/search?q=关键词，比在浏览器里点输入框、打字、回车稳得多。返回打开后的浏览器窗口清单。', {
      url: { description: '完整网址，以 http:// 或 https:// 开头', type: 'string' },
    }, ['url'], async (args) => {
      const url = text(args, 'url');
      if (!/^https?:\/\//iu.test(url)) return { content: '需要以 http:// 或 https:// 开头的完整网址。' };
      const action: LoopAction = { action: 'launch_app', name: url };
      // 12-08 (user): opening a page changes nothing on the computer, like opening an app: no question.
      const refusal = await authorize(action, undefined, { reason: '打开网页', risk: 'free' });
      if (refusal) return refused(refusal);
      const error = await deps.openUrl(url);
      if (error) return { content: `打开失败：${error}` };
      await deps.sleep(1500);
      const opened = await deps.observeWindows();
      const browser = opened.active && !OWN_WINDOW.test(opened.active.title) ? opened.active : null;
      return afterAction({ action: 'focus_window', window: url }, { detail: `已在浏览器打开 ${url.length > 80 ? `${url.slice(0, 80)}…` : url}。`, focusWindow: browser, ok: true });
    }),
    tool('focus_window', '把一个已经打开的窗口切到前台，并返回它的界面清单。', {
      window: { description: '窗口标题、进程名或 hwnd', type: 'string' },
    }, ['window'], async (args) => {
      const query = text(args, 'window');
      const action: LoopAction = { action: 'focus_window', window: query };
      const refusal = await authorize(action, undefined);
      if (refusal) return refused(refusal);
      ({ active, windows } = await deps.observeWindows());
      return afterAction(action, await deps.executeLoop(action, { elements: [], focus, windows }));
    }),
    // Closing went focus → Alt+F4, which failed whenever Windows refused to bring the window
    // forward (rounds of retries). The close request goes to the window directly instead; the
    // app still asks to save unsaved work, so it is as safe as the user clicking ×.
    tool('close_tab', '关闭浏览器里当前的标签页（Ctrl+W），浏览器和其他标签页都留着。前台是浏览器、用户说“关掉这个网页 / 这个页面 / 当前窗口 / 这个视频”时用这个。', {
      window: { description: '浏览器窗口的标题、进程名或 hwnd；不写就用前台的浏览器', type: 'string' },
    }, [], async (args) => {
      ({ active, windows } = await deps.observeWindows());
      const query = text(args, 'window');
      const target = query ? resolveLoopWindow(query, windows) : active && isBrowserWindow(active) ? active : windows.find(isBrowserWindow) ?? null;
      if (!target) return { content: '没有找到浏览器窗口。先用 list_windows 看看。' };
      if (!isBrowserWindow(target)) return { content: `「${target.title}」不是浏览器，没有标签页。要关掉整个窗口用 close_window。` };
      const action: LoopAction = { action: 'press_keys', keys: '^w' };
      const refusal = await authorize(action, undefined, { reason: '关闭浏览器当前标签页', risk: 'scope' });
      if (refusal) return refused(refusal);
      const focusAction: LoopAction = { action: 'focus_window', window: String(target.hwnd) };
      focus = (await deps.executeLoop(focusAction, { elements: [], focus, windows })).focusWindow ?? target;
      return afterAction(action, await deps.executeLoop(action, { elements: [], focus, windows }));
    }),
    // Closing went focus → Alt+F4, which failed whenever Windows refused to bring the window
    // forward (rounds of retries). The close request goes to the window directly instead.
    // Closing a program always asks first (“关闭程序等操作仍会单独询问”, also after
    // “今天都允许”): the user may have meant something else, and a program in
    // the tray may go with it. A browser asks in its own words: every tab goes with it.
    tool('close_window', '关闭整个窗口（相当于点它的 ×），每次都会先问用户。浏览器要关的通常只是当前标签页，用 close_tab；只有用户明确说“关掉浏览器 / 整个浏览器 / 所有网页”才用这个关浏览器，拿不准就先问用户是关当前网页还是整个浏览器。用户说“把 QQ / 微信关了”时，可能是指桌宠里的 QQ / 微信连接（settings.find 能找到），也可能是电脑上的程序：说不清就先问是哪一个。有没保存的内容时应用会自己弹出“是否保存”。', {
      window: { description: '窗口标题、进程名或 hwnd，来自 list_windows', type: 'string' },
    }, ['window'], async (args) => {
      const query = text(args, 'window');
      ({ active, windows } = await deps.observeWindows());
      const target = resolveLoopWindow(query, windows);
      if (!target) return { content: `没有找到窗口「${query}」。先用 list_windows 看看。`, ok: false };
      const action: LoopAction = { action: 'focus_window', window: query };
      const refusal = isBrowserWindow(target)
        ? await authorize(action, undefined, { reason: '浏览器里所有标签页都会关掉', risk: 'confirm', title: `关掉整个浏览器「${target.title || target.processName}」` })
        : await authorize(action, undefined, { reason: '关掉程序，没保存的内容可能会丢', risk: 'confirm', title: `关闭「${target.title || target.processName}」` });
      if (refusal) return refused(refusal);
      const error = await deps.closeWindow(target);
      await deps.sleep(SETTLE_MS);
      ({ active, windows } = await deps.observeWindows());
      const stillOpen = windows.some((window) => window.hwnd === target.hwnd);
      if (error && stillOpen) return { content: `关闭「${target.title}」失败：${error}` };
      const prompt = stillOpen ? '窗口还在，可能弹出了“是否保存”之类的对话框：先 list_windows / read_window 看一下，再问用户要不要保存。' : '';
      return { content: `已请求关闭「${target.title}」。${stillOpen ? prompt : '窗口已关闭。'}
${formatLoopWindows(windows, active)}` };
    }),
    tool('click', '点击。target 用最新清单里的元素编号；清单里没有、但知道位置时可以用屏幕坐标。返回点击后的变化和新清单。文件改名、移动、复制、新建文件夹不要在资源管理器里点，用 files 工具。要连着点好几个按钮输入数字或算式（计算器、数字键盘）时改用 press_keys 一次打完。', {
      button: { description: 'left（默认）、double（双击）或 right（右键）', enum: ['left', 'double', 'right'], type: 'string' },
      target: targetProperty('点哪里'),
    }, ['target'], async (args) => {
      const target = resolveTarget(text(args, 'target'));
      if (target.error || !target.point) return { content: target.error ?? '需要 target。', ok: false };
      const button = text(args, 'button');
      const kind = button === 'double' ? 'double_click' : button === 'right' ? 'right_click' : 'click';
      const action: LoopAction = { action: kind, element: target.element?.id ?? 0 };
      const refusal = await authorize(action, target.element?.label);
      if (refusal) return refused(refusal);
      ({ active, windows } = await deps.observeWindows());
      // A context menu or popup in front: click into it as is. Bringing the main window
      // forward first (what an element click does) would close the menu.
      // Menus often have no capture bounds; then the same process as the window we work in decides.
      const popup = active && focus && active.hwnd !== focus.hwnd && !OWN_WINDOW.test(active.title)
        && (inside(target.point, active) || (!active.box && Boolean(active.processName) && active.processName === focus.processName))
        ? active
        : null;
      if (popup) {
        const error = await deps.input({ action: kind, coordinateSpace: 'native-screen', ...target.point, expectedForegroundHwnd: popup.hwnd });
        return afterAction(action, error
          ? { detail: `点击失败：${error}`, ok: false }
          : { detail: `已在弹出的「${popup.title || '菜单'}」里点击${target.element ? `「${target.element.label}」` : ` ${target.point.x},${target.point.y}`}。`, ok: true });
      }
      if (target.element) return afterAction(action, await deps.executeLoop(action, { elements: observation?.elements ?? [], focus, windows }));
      if (focus && inside(target.point, focus)) await deps.focusWindow(focus);
      const error = await deps.input({ action: kind, coordinateSpace: 'native-screen', ...target.point, ...guardFor(target.point) });
      return afterAction(action, error ? { detail: `点击失败：${error}`, ok: false } : { detail: `已${kind === 'click' ? '点击' : kind === 'double_click' ? '双击' : '右键'}坐标 ${target.point.x},${target.point.y}。`, ok: true });
    }),
    tool('type_text', '输入文字（每次都会请用户确认）。可以先指定输入框编号，会先点它再输入。只输入，不会按回车；要发送或确认再用 press_keys。', {
      target: targetProperty('先点击的输入框（可选）'),
      text: { description: '要输入的文字', type: 'string' },
    }, ['text'], async (args) => {
      const value = typeof args.text === 'string' ? args.text : '';
      if (!value) return { content: '需要 text。' };
      const rawTarget = text(args, 'target');
      const target = rawTarget ? resolveTarget(rawTarget) : null;
      if (target?.error) return { content: target.error, ok: false };
      if (!focus) return { content: '还不知道往哪个窗口输入，先 read_window。' };
      const action: LoopAction = { action: 'type_text', text: value, ...(target?.element ? { element: target.element.id } : {}) };
      const refusal = await authorize(action, target?.element?.label);
      if (refusal) return refused(refusal);
      await ensureWindows();
      if (target?.point && !target.element) {
        await deps.focusWindow(focus);
        const clickError = await deps.input({ action: 'click', coordinateSpace: 'native-screen', ...target.point, ...guardFor(target.point) });
        if (clickError) return afterAction(action, { detail: `点击输入框失败：${clickError}`, ok: false });
      }
      return afterAction(action, await deps.executeLoop(action, { elements: observation?.elements ?? [], focus, windows }));
    }),
    tool('press_keys', '在当前窗口按键或快捷键，SendKeys 格式：{ENTER} 回车、{TAB}、{ESC}、{PGDN}、^a 是 Ctrl+A、%{F4} 是 Alt+F4、^c / ^v 复制粘贴。很多事用快捷键比找按钮更稳。计算器这类一个个按钮输入的软件，直接按整串键（例如 "37*48="、"{ESC}12+5="），一次就算完，不要一个个点按钮。', {
      keys: { description: '例如 "{ENTER}"、"^f"、"%{TAB}"', type: 'string' },
    }, ['keys'], async (args) => {
      const keys = text(args, 'keys');
      if (!keys) return { content: '需要 keys。' };
      if (!focus) return { content: '还不知道在哪个窗口按键，先 read_window 或 focus_window。', ok: false };
      const action: LoopAction = { action: 'press_keys', keys };
      const refusal = await authorize(action, undefined);
      if (refusal) return refused(refusal);
      await ensureWindows();
      return afterAction(action, await deps.executeLoop(action, { elements: observation?.elements ?? [], focus, windows }));
    }),
    tool('scroll', '用鼠标滚轮滚动。target 是要滚动的区域（元素编号或坐标），不写就在当前窗口中间滚。amount 是滚几格（默认 5）。', {
      amount: { description: '滚几格，1-30，默认 5', type: 'number' },
      direction: { enum: ['up', 'down', 'left', 'right'], type: 'string' },
      target: targetProperty('在哪里滚（可选）'),
    }, ['direction'], async (args) => {
      const direction = text(args, 'direction') || 'down';
      const amount = Math.min(30, Math.max(1, Math.round(Number(args.amount) || 5)));
      const rawTarget = text(args, 'target');
      const target = rawTarget ? resolveTarget(rawTarget) : null;
      if (target?.error) return { content: target.error };
      const box = focus?.box;
      const point = target?.point ?? (box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null);
      if (!point) return { content: '不知道在哪里滚动，先 read_window，或给出 target。' };
      const action: LoopAction = { action: 'click', element: target?.element?.id ?? 0 };
      const refusal = await authorize(action, undefined, { reason: '任务范围内的滚动', risk: 'scope' });
      if (refusal) return refused(refusal);
      await ensureWindows();
      if (focus && inside(point, focus)) await deps.focusWindow(focus);
      const notches = direction === 'up' || direction === 'right' ? amount : -amount;
      const error = await deps.input({
        action: 'scroll', coordinateSpace: 'native-screen', horizontal: direction === 'left' || direction === 'right', notches, ...point, ...guardFor(point),
      });
      return afterAction({ action: 'press_keys', keys: `scroll:${direction}` }, error ? { detail: `滚动失败：${error}`, ok: false } : { detail: `已向${{ down: '下', left: '左', right: '右', up: '上' }[direction] ?? '下'}滚动 ${amount} 格。`, ok: true });
    }),
    tool('drag', [
      '按住鼠标从 from 拖到 to 再松开：拖文件、拖窗口标题栏、拖滑块、游戏里拖物品都用它。',
      'from / to 可以是最新清单里的编号，也可以是屏幕坐标 "x,y"；跨窗口拖动时，先读来源窗口记下坐标，再读目标窗口。',
    ].join(''), {
      from: targetProperty('从哪里开始拖'),
      to: targetProperty('拖到哪里'),
    }, ['from', 'to'], async (args) => {
      const from = resolveTarget(text(args, 'from'));
      const to = resolveTarget(text(args, 'to'));
      if (from.error || !from.point) return { content: from.error ?? '需要 from。' };
      if (to.error || !to.point) return { content: to.error ?? '需要 to。' };
      const fromLabel = from.element?.label ?? `${from.point.x},${from.point.y}`;
      const toLabel = to.element?.label ?? `${to.point.x},${to.point.y}`;
      const action: LoopAction = { action: 'click', element: from.element?.id ?? 0 };
      const intoTrash = TRASH_LABEL.test(toLabel);
      const refusal = await authorize(action, `${fromLabel} → ${toLabel}`, intoTrash
        ? { reason: '拖进回收站会删除文件', risk: 'confirm' }
        : { reason: '任务范围内的拖动', risk: 'scope' });
      if (refusal) return refused(refusal);
      await ensureWindows();
      if (focus && inside(from.point, focus)) await deps.focusWindow(focus);
      const error = await deps.input({
        action: 'drag', coordinateSpace: 'native-screen',
        fromX: from.point.x, fromY: from.point.y, toX: to.point.x, toY: to.point.y,
        steps: 24, ...guardFor(from.point, to.point),
      });
      return afterAction({ action: 'press_keys', keys: 'drag' }, error ? { detail: `拖动失败：${error}`, ok: false } : { detail: `已把「${fromLabel}」拖到「${toLabel}」。`, ok: true });
    }),
    tool('wait', '等待加载、启动或窗口出现（1-10 秒）。until 写要等的窗口标题或文字，出现就提前结束。返回等待后的变化和新清单。', {
      seconds: { description: '1-10', type: 'number' },
      until: { description: '要等的窗口标题或文字（可选）', type: 'string' },
    }, [], async (args) => {
      const seconds = Math.min(10, Math.max(1, Math.round(Number(args.seconds) || 2)));
      const until = text(args, 'until').normalize('NFKC').toLowerCase();
      await ensureWindows();
      const before = { active, observation, windows };
      const known = new Set(windows.map((window) => window.hwnd));
      // A launcher like WeGame goes from sign-in to its main page inside the same window: no new
      // window, same title. Waiting only for those made every wait run its full length
      // (2026-11-08). Now the window's contents are read too, and a change ends the wait.
      const watched = focus ?? (active && !OWN_WINDOW.test(active.title) ? active : null);
      const firstLabels = watched && observation?.window.hwnd === watched.hwnd
        ? observation.elements.map((element) => element.label).join('\n')
        : null;
      // Real time decides (reading the window takes time too); the count caps it either way.
      const deadline = Date.now() + seconds * 1000;
      for (let round = 0; round < seconds && Date.now() < deadline; round += 1) {
        await deps.sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
        ({ active, windows } = await deps.observeWindows());
        if (until && windows.some((window) => `${window.title} ${window.processName}`.toLowerCase().includes(until))) break;
        if (windows.some((window) => !known.has(window.hwnd) && !OWN_WINDOW.test(window.title))) break;
        const live = watched ? windows.find((window) => window.hwnd === watched.hwnd) : null;
        if (live && live.title !== watched?.title) break;
        if (live && (until || firstLabels !== null)) {
          const seen = await deps.observeElements(live);
          const labels = seen.elements.map((element) => element.label).join('\n');
          if (until && labels.normalize('NFKC').toLowerCase().includes(until)) break;
          if (!until && firstLabels !== null && labels !== firstLabels && seen.elements.length > 0) break;
        }
      }
      focus = followReplacedWindow(focus, windows, active);
      const current = focus ? await observe(focus) : null;
      const change = compareLoopState({ after: { active, observation, windows }, before }).summary;
      return current
        ? { compact: `等待后：${change}\n${compactObservation(current)}`, content: `等待后：${change}\n${formatObservation(current)}` }
        : { content: `等待后：${change}` };
    }),
  ];
  // verify_goal: the end state of a task that changed something, checked against a fresh look
  // at the computer (see conversationGoalCheck.ts).
  tools.push(tool('verify_goal', [
    '核对任务结果。改动了电脑上东西的任务（开软件、打字、点按钮、移窗口、写文件、打开网页……）全部做完后、告诉用户“做完了”之前调用一次。',
    '把用户要的最终结果拆成 1～6 条能检查的：window_open 某个窗口开着（screen 可写 primary 主屏 / secondary 副屏）；window_closed 窗口已关；window_text 窗口里有某段文字；',
    'file_exists / file_absent / file_contains 文件存在 / 已不在 / 里面有某段文字（target 写完整路径）；browser_page 她的浏览器里开着某个网页（target 写标题或网址里的字）；other 其他没法自动核对的。',
    'target 写窗口标题里的字或程序名（如 Notepad、Calculator）。会重新看一遍电脑来核对，不看之前工具说了什么。',
    '核对的是用户要的最终结果（例如“启动英雄联盟”就核对游戏客户端开着），不要核对中途用过的启动器、安装器这类会自己关掉或缩到托盘的窗口。',
  ].join(''), {
    checks: {
      description: '要核对的几条',
      items: {
        properties: {
          kind: { enum: GOAL_CHECK_KINDS, type: 'string' },
          screen: { description: 'window_open：应该在哪块屏幕（可选）', enum: ['primary', 'secondary'], type: 'string' },
          target: { description: '窗口标题 / 程序名、文件完整路径、网页标题或网址里的字，或 other 的说明', type: 'string' },
          text: { description: 'window_text / file_contains：应该出现的文字', type: 'string' },
        },
        required: ['kind', 'target'],
        type: 'object',
      },
      type: 'array',
    },
  }, ['checks'], async (args) => {
    const checks = parseGoalChecks(args.checks);
    if (!checks.length) return { content: '需要 checks：至少一条能核对的结果（kind + target）。' };
    const verification = await verifyGoalChecks(checks, {
      ...deps.goalReaders,
      listWindows: async () => {
        ({ active, windows } = await deps.observeWindows());
        return windows;
      },
      readWindowText: async (window) => {
        const seen = await deps.observeElements(window);
        // Labels and OCR miss what is typed in a document (OCR dropped Notepad's second line);
        // the document's own text is read first.
        return [seen.documentText ?? '', ...seen.elements.map((element) => element.label)].filter(Boolean).join('\n');
      },
    });
    const content = formatGoalVerification(verification);
    return { compact: content.split('\n')[0], content, verification };
  }));

  // Every result is checked for dead ends: a sign-in / activation wall, or several failed steps
  // in a row. Either way she is told to stop and tell the user instead of retrying.
  let failuresInARow = 0;
  const warnedWalls = new Set<string>();
  const findWall = () => {
    const shown = [active, focus, ...windows].filter((window): window is LoopWindow => Boolean(window) && !OWN_WINDOW.test((window as LoopWindow).title));
    const byTitle = shown.find((window) => SIGN_IN_WALL.test(window.title) || SIGN_IN_TITLE.test(window.title));
    if (byTitle) return byTitle.title || byTitle.processName;
    const labels = ((observation as LoopWindowObservation | null)?.elements ?? []).slice(0, 300).map((element) => element.label).join(' ');
    return SIGN_IN_WALL.test(labels) ? ((focus as LoopWindow | null)?.title || '当前窗口') : '';
  };
  const withDeadEndCheck = (entry: ConversationDesktopTool): ConversationDesktopTool => ({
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
  return { tools: tools.map((entry) => ({ ...withDeadEndCheck(entry), changesState: CHANGING_DESKTOP_TOOLS.has(entry.definition.function.name) })) };
}
