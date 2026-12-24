import type { PetConfig } from '../../../types';
import { setElevatedInputApprover } from '../../desktopTools/desktopInputFocusRetry';
import { formatElementMarks, type LoopElement } from '../../loop/elementMarks';
import type { LoopAction } from '../../loop/loopActions';
import { classifyLoopActionRisk, createActionApprovalRequest, createTaskScopeApprovalRequest, type LoopActionRisk } from '../../loop/loopApproval';
import type { LoopActionOutcome } from '../../loop/loopExecutor';
import { compareLoopState } from '../../loop/loopVerification';
import type { LoopWindow, LoopWindowObservation } from '../../loop/observationTiers';
import { defaultDependencies } from './desktopToolDependencies';
import { OWN_WINDOW, text, type ConversationDesktopTool, type DesktopToolDependencies, type DesktopToolResult } from './desktopToolTypes';

export const SETTLE_MS = 600;
/**
 * How long the UI needs after each kind of action before it is read again (2026-12-16, fast
 * rounds: a fixed 600 ms after every step). Typing, keys and moving a window show at once; a click
 * may open something. The final verify_goal still catches anything read too early.
 */
const SETTLE_AFTER: Partial<Record<LoopAction['action'], number>> = {
  click: 400,
  double_click: 400,
  focus_window: 250,
  press_keys: 250,
  right_click: 400,
  type_text: 250,
};
const MAX_ACTIONS = 40;
const MAX_DURATION_MS = 5 * 60_000;
const NO_VISION_HINT = '（没有配置视觉模型，看不了画面：纯图标按钮可以改用快捷键、命令、清单里相邻文字的坐标，或请用户告诉你位置；必要时提醒用户可以在设置里配置一个视觉模型。）';

export function inside(point: { x: number; y: number }, window: LoopWindow | null) {
  const box = window?.box;
  return Boolean(box && point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height);
}

/** The window a login/splash screen turned into keeps its title or process. */
export function followReplacedWindow(focus: LoopWindow | null, windows: LoopWindow[], active: LoopWindow | null) {
  if (!focus || focus.hwnd === 0 || windows.some((window) => window.hwnd === focus.hwnd)) return focus;
  return windows.find((window) => window.title && window.title === focus.title && window.box)
    ?? windows.find((window) => window.processName && window.processName === focus.processName && window.box)
    ?? (active && !OWN_WINDOW.test(active.title) ? active : null);
}

export interface DesktopSessionOptions {
  dependencies?: Partial<DesktopToolDependencies>;
  goal: string;
  now?: () => number;
  requestApproval: (request: { detail: string; irreversible?: boolean; title: string }) => Promise<boolean>;
  settings: PetConfig['settings'];
}

/**
 * What the desktop tools of one reply share: the windows and the numbered list she saw last, the
 * window she works in, what the user allowed, and how much she did already.
 */
export class DesktopSession {
  readonly deps: DesktopToolDependencies;
  active: LoopWindow | null = null;
  windows: LoopWindow[] = [];
  focus: LoopWindow | null = null;
  observation: LoopWindowObservation | null = null;
  readonly launched = new Set<string>();
  private readonly now: () => number;
  private scopeApproved = false;
  private denied = false;
  private previousAction: LoopAction | null = null;
  /** The field she last typed into (its label): Enter after it may only sign in or search. */
  private previousLabel: string | undefined;
  private actions = 0;
  private startedAt: number | null = null;
  private approvalWaitMs = 0;
  /** A refused or over-the-limit step did not happen; over the limit means: stop and ask. */
  private refusalStops = false;

  constructor(private readonly options: DesktopSessionOptions) {
    this.deps = { ...defaultDependencies(options.settings), ...options.dependencies };
    this.now = options.now ?? Date.now;
    // A window running as administrator (WeGame, some launchers) ignores normal input; the user
    // can let an elevated helper act for this conversation (Windows asks once more).
    setElevatedInputApprover(() => this.approve({
      detail: [
        '要操作的窗口是以管理员身份运行的（例如 WeGame），普通权限点不动它。',
        '同意后 Windows 会再弹一个确认框，点“是”即可。管理员助手只负责点击和输入，几分钟不用会自动关闭。',
      ].join('\n'),
      irreversible: false,
      title: '临时使用管理员权限操作这个窗口',
    }));
  }

  async refreshWindows() {
    ({ active: this.active, windows: this.windows } = await this.deps.observeWindows());
  }

  async ensureWindows() {
    if (!this.windows.length) await this.refreshWindows();
  }

  /** What an action works with; the elements of the latest list unless given. */
  context(elements: LoopElement[] = this.observation?.elements ?? []) {
    return { elements, focus: this.focus, windows: this.windows };
  }

  snapshot() {
    return { active: this.active, observation: this.observation, windows: this.windows };
  }

  async observe(window: LoopWindow) {
    this.focus = window;
    this.observation = window.hwnd === 0 ? await this.deps.observeScreen() : await this.deps.observeElements(window);
    this.focus = this.observation.window;
    return this.observation;
  }

  formatObservation(current: LoopWindowObservation) {
    const status = current.captureStatus === 'not-capturable'
      ? '窗口最小化或不可见，先 focus_window。'
      : current.ocrStatus !== 'ok' ? '文字识别不可用，只有控件信息。' : '';
    const list = current.elements.length ? formatElementMarks(current.elements) : `（没有读到元素，可能还在加载，wait 一下再读）${this.deps.look ? '' : NO_VISION_HINT}`;
    return [`窗口「${current.window.title || current.window.processName}」（${current.elements.length} 个元素${status ? `，${status}` : ''}）：`, list].join('\n');
  }

  compactObservation(current: LoopWindowObservation) {
    return `（读过窗口「${current.window.title || current.window.processName}」，${current.elements.length} 个元素；编号以最新一次为准）`;
  }

  private async approve(request: { detail: string; irreversible?: boolean; title: string }) {
    const asked = this.now();
    const granted = await this.options.requestApproval(request);
    this.approvalWaitMs += this.now() - asked;
    return granted;
  }

  refused(text: string): DesktopToolResult {
    return { content: text, ok: false, ...(this.refusalStops ? { stopAndAsk: true } : {}) };
  }

  /** Returns a refusal message, or null when the action may run. */
  async authorize(action: LoopAction, label: string | undefined, override?: { reason: string; risk: LoopActionRisk; soft?: boolean; title?: string }) {
    this.refusalStops = false;
    if (this.denied) return '用户没有允许操作电脑。不要再尝试，直接告诉用户。';
    this.startedAt ??= this.now();
    this.refusalStops = true;
    if (this.actions >= MAX_ACTIONS) return `这次已经操作了 ${MAX_ACTIONS} 步，先停下，把进展告诉用户，问要不要继续。`;
    if (this.now() - this.startedAt - this.approvalWaitMs > MAX_DURATION_MS) return '这次操作超过 5 分钟了，先停下，把进展告诉用户。';
    this.refusalStops = false;
    const { reason, risk, soft } = override ?? classifyLoopActionRisk(action, { elementLabel: label, previousAction: this.previousAction, previousLabel: this.previousLabel, windowProcessName: this.focus?.processName });
    if (action.action === 'type_text') this.previousLabel = label;
    if (risk === 'confirm') {
      const request = override?.title
        ? { detail: `${override.title}\n原因：${reason}`, title: override.title }
        : { detail: createActionApprovalRequest(action, reason, label).detail, title: '' };
      // soft: "今天都允许" covers it; sending, deleting, paying and closing ask every time.
      if (!await this.approve({ detail: request.detail, irreversible: !soft, title: request.title || request.detail.split('\n')[0] })) return '用户拒绝了这一步，没有执行。换个方法，或问用户。';
      return null;
    }
    if (risk === 'scope' && !this.scopeApproved) {
      const request = createTaskScopeApprovalRequest(this.options.goal);
      if (!await this.approve({ detail: request.detail, irreversible: false, title: '让我操作你的电脑' })) {
        this.denied = true;
        return '用户没有允许操作电脑。不要再尝试，直接告诉用户。';
      }
      this.scopeApproved = true;
    }
    return null;
  }

  /** After an action: let the UI settle, re-read the windows and the focused window, report the change. */
  async afterAction(action: LoopAction, outcome: LoopActionOutcome): Promise<DesktopToolResult> {
    this.actions += 1;
    this.previousAction = action;
    if (outcome.focusWindow) this.focus = outcome.focusWindow;
    const before = this.snapshot();
    if (action.action !== 'launch_app') await this.deps.sleep(SETTLE_AFTER[action.action] ?? SETTLE_MS);
    await this.refreshWindows();
    this.focus = followReplacedWindow(this.focus, this.windows, this.active);
    const current = this.focus ? await this.observe(this.focus) : null;
    if (!current) this.observation = null;
    const change = outcome.ok ? compareLoopState({ after: this.snapshot(), before }).summary : '';
    // A failed input is usually a dialog or another window in front; say which, so the model
    // deals with it instead of retrying the same click.
    const blocker = !outcome.ok && this.active && this.active.hwnd !== this.focus?.hwnd && !OWN_WINDOW.test(this.active.title)
      ? `当前前台是「${this.active.title || this.active.processName}」，可能挡住了目标窗口：先处理它（例如关掉对话框），或 read_window 读它。`
      : '';
    const head = [`结果：${outcome.ok ? '' : '失败，'}${outcome.detail}`, change ? `变化：${change}` : '', blocker].filter(Boolean).join('\n');
    return current
      ? { compact: `${head}\n${this.compactObservation(current)}`, content: `${head}\n${this.formatObservation(current)}` }
      : { content: head };
  }

  /** "12" / "[12]" → element of the latest list; "x,y" → native screen point. */
  resolveTarget(raw: string): { element?: LoopElement; error?: string; point?: { x: number; y: number } } {
    const id = /^\s*[[#]?(\d+)\]?\s*$/u.exec(raw);
    if (id) {
      const element = this.observation?.elements.find((item) => item.id === Number(id[1]));
      if (!element) return { error: this.observation ? `最新清单里没有编号 [${id[1]}]，先 read_window。` : '还没有读过窗口，先 read_window 拿到编号。' };
      if (!element.enabled) return { error: `[${element.id}]「${element.label}」当前不可用。` };
      return { element, point: element.center };
    }
    const xy = /^\s*@?\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/u.exec(raw);
    if (xy) return { point: { x: Math.round(Number(xy[1])), y: Math.round(Number(xy[2])) } };
    return { error: `看不懂位置「${raw}」：写元素编号（如 12）或屏幕坐标（如 "640,360"）。` };
  }

  // What a click / typing step acts on, named before it runs: the window plus the element's
  // label (list numbers change with every read, so they cannot tell a retry from another target).
  private describeTarget(raw: string) {
    const resolved = raw ? this.resolveTarget(raw) : null;
    const where = this.focus ? (this.focus.title || this.focus.processName || '') : '';
    const what = resolved?.element?.label ? resolved.element.label.slice(0, 40) : resolved?.point ? `坐标 ${resolved.point.x},${resolved.point.y}` : '';
    return [where, what].filter(Boolean).join(' 里的 ') || undefined;
  }

  /** Adds what the step acted on to its result. */
  naming(run: ConversationDesktopTool['run']): ConversationDesktopTool['run'] {
    return async (args) => {
      const target = this.describeTarget(text(args, 'target'));
      const result = await run(args);
      return target ? { ...result, target } : result;
    };
  }

  /** The window that must be in front for raw input at these points. */
  guardFor(...points: Array<{ x: number; y: number }>) {
    const { focus } = this;
    return focus && focus.hwnd > 0 && points.every((point) => inside(point, focus))
      ? { expectedForegroundHwnd: focus.hwnd, ...(focus.pid ? { expectedForegroundPid: focus.pid } : {}) }
      : {};
  }
}
