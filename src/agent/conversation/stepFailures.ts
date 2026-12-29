import type { GoalVerification } from './conversationGoalCheck';

/**
 * Failed steps of one task, kept per action + target (12-17 outside review: they were kept per tool
 * name, so "change A failed, the same tool changed B fine" cleared A's failure and the card said
 * 已完成). A step stays open until the same action on the same target works (a retry), or a goal
 * check passes for that target.
 *
 * Record shape follows the reviewer's suggestion: task → step id, tool, action type, target,
 * result, check state. The step id is kept for the card and logs only: a retry is a new call with a
 * new id, so "the same step done again" is matched by action + target.
 */
export interface StepIdentity {
  /** Tool name plus its kind of action where it has one (click + double, files + move …). */
  action: string;
  /** What it acted on, normalized; '' when nothing in the call names it. */
  target: string;
  /** The target is a real name (a window, a file, a button), not a guess from the arguments. */
  targetKnown: boolean;
  /** The target as written, for the card. */
  label?: string;
}

export interface OpenStepFailure extends StepIdentity {
  stepId?: string;
  /** It only looked (a window that was not there): settled once she got on. */
  looked?: boolean;
  /** For the card: what was tried, in plain words. */
  shown: string;
}

export type StepFailures = Map<string, OpenStepFailure>;

// Arguments that name what a step acts on, best first. Free text she types is never used.
const TARGET_KEYS = ['path', 'file', 'from', 'to', 'window', 'url', 'name', 'until', 'query', 'id', 'target'];
const ACTION_KEYS = ['button', 'action', 'kind', 'mode', 'operation', 'op'];
const NEVER_SHOWN = new Set(['text', 'content', 'password', 'value', 'body', 'message']);

const VERBS: Record<string, string> = {
  click: '点',
  'click:double': '双击',
  'click:right': '右键',
  close_tab: '关闭标签页',
  close_window: '关闭',
  drag: '拖动',
  focus_window: '切到',
  launch_app: '打开',
  open_url: '打开网页',
  press_keys: '按键',
  type_text: '输入到',
};

function normalize(value: string) {
  return value.toLowerCase().replace(/\s+/gu, ' ').trim();
}

function scalar(value: unknown) {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** Action + target of one call. `named` is what the tool itself said it acted on (see ConversationToolOutput.target). */
export function identifyStep(name: string, args: Record<string, unknown> | null, named?: string): StepIdentity {
  const kind = ACTION_KEYS.map((key) => scalar(args?.[key])).find(Boolean);
  const action = kind && !(name === 'click' && kind === 'left') ? `${name}:${kind}` : name;
  if (named?.trim()) return { action, label: named.trim(), target: normalize(named), targetKnown: true };
  for (const key of TARGET_KEYS) {
    const value = scalar(args?.[key]);
    // A bare list number ("12") changes with every read of the window: not a name.
    if (value && !/^\s*[[#]?\d+\]?\s*$/u.test(value)) return { action, label: value, target: normalize(value), targetKnown: true };
  }
  // Nothing names it: the rest of the call, without what she types, so the same call again matches.
  const rest = args ? Object.keys(args).sort().filter((key) => !NEVER_SHOWN.has(key)).map((key) => `${key}=${JSON.stringify(args[key])}`).join('&') : '';
  return { action, target: rest, targetKnown: false };
}

function stepKey(step: StepIdentity) {
  return `${step.action}|${step.target}`;
}

function describe(name: string, step: StepIdentity) {
  const verb = VERBS[step.action] ?? VERBS[name] ?? name;
  return step.targetKnown ? `${verb}「${(step.label ?? step.target).slice(0, 40)}」` : verb;
}

// A check names a window or file the way she wrote it ("记事本", "D:\a.txt"); a step names it as
// seen ("无标题 - Notepad 里的「保存」"). Same thing when one contains the other.
function checkCovers(checkTarget: string, step: OpenStepFailure) {
  const check = normalize(checkTarget);
  if (check.length < 2) return false;
  return step.target.includes(check) || check.includes(step.target);
}

export interface StepResultLike {
  changedState?: boolean;
  id?: string;
  /** The step only looks, whether it worked or not. */
  looks?: boolean;
  name: string;
  ok: boolean;
  step?: StepIdentity;
  verification?: GoalVerification;
}

// Finding her way: one of these failing and the next one working is how looking goes. Reading a named
// file or page is not in here: that A could not be read is not made good by reading B.
const FINDING_THE_WAY = new Set(['focus_window', 'list_windows', 'look', 'read_window', 'run_command']);

/** 12-26: an uninstall that was done and checked ended as failed, because the first window title was a guess. */
function settleLooks(open: StepFailures, result: StepResultLike) {
  if (!result.ok || !(result.changedState || (result.looks && FINDING_THE_WAY.has(result.name)))) return;
  [...open].forEach(([key, step]) => {
    if (step.looked && (result.changedState || FINDING_THE_WAY.has(step.action.split(':')[0]))) open.delete(key);
  });
}

export function noteStepResults(open: StepFailures, results: StepResultLike[]) {
  results.forEach((result) => {
    const verification = result.verification;
    if (result.ok && verification) {
      // A check that all passed covers the steps it looked at. Steps whose target is unknown
      // cannot be matched to a check, so a fully passing check still covers them (as before).
      if (verification.failed === 0 && verification.passed > 0) {
        const passedTargets = verification.outcomes.filter((outcome) => outcome.status === 'passed').map((outcome) => outcome.check.target);
        [...open].forEach(([key, step]) => {
          if (!step.targetKnown || passedTargets.some((target) => checkCovers(target, step))) open.delete(key);
        });
      }
      return;
    }
    const step = result.step ?? { action: result.name, target: '', targetKnown: false };
    const key = stepKey(step);
    settleLooks(open, result);
    if (result.ok) open.delete(key);
    else open.set(key, { ...step, ...(result.looks ? { looked: true } : {}), shown: describe(result.name, step), ...(result.id ? { stepId: result.id } : {}) });
  });
  return open;
}

/** For the task card: which step did not get done. */
export function describeOpenFailures(open: StepFailures) {
  const steps = [...open.values()];
  if (!steps.length) return '';
  const first = steps[0].targetKnown ? `${steps[0].shown}没做成` : '有一步没做成';
  return `${first}${steps.length > 1 ? `（还有 ${steps.length - 1} 步也没成）` : ''}，后来也没有重新做成`;
}
