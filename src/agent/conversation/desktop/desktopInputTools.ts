import type { LoopAction } from '../../loop/loopActions';
import { inside, type DesktopSession } from './desktopSession';
import { planKeyPress } from './keyPressPlan';
import { OWN_WINDOW, text, tool, type ConversationDesktopTool } from './desktopToolTypes';

// Mouse and keyboard inside a window.

/** The marker shows this long before the click, so the eye catches it first. */
const MARKER_LEAD_MS = 350;
const TRASH_LABEL = /(?:回收站|废纸篓|recycle|trash)/iu;

const targetProperty = (what: string) => ({ description: `${what}：最新清单里的元素编号（如 12），或屏幕坐标 "x,y"（清单每行的 @x,y 就是坐标）`, type: 'string' });

export function createDesktopInputTools(s: DesktopSession): ConversationDesktopTool[] {
  return [
    tool('click', '点击。target 用最新清单里的元素编号；清单里没有、但知道位置时可以用屏幕坐标。返回点击后的变化和新清单。文件改名、移动、复制、新建文件夹不要在资源管理器里点，用 files 工具。要连着点好几个按钮输入数字或算式（计算器、数字键盘）时改用 press_keys 一次打完。', {
      button: { description: 'left（默认）、double（双击）或 right（右键）', enum: ['left', 'double', 'right'], type: 'string' },
      target: targetProperty('点哪里'),
    }, ['target'], s.naming(async (args) => {
      const target = s.resolveTarget(text(args, 'target'));
      if (target.error || !target.point) return { content: target.error ?? '需要 target。', ok: false };
      const button = text(args, 'button');
      const kind = button === 'double' ? 'double_click' : button === 'right' ? 'right_click' : 'click';
      const action: LoopAction = { action: kind, element: target.element?.id ?? 0 };
      const refusal = await s.authorize(action, target.element?.label);
      if (refusal) return s.refused(refusal);
      // Where she is about to click, shown a moment before (Skydive-style, 12-17).
      if (s.deps.showMarker) {
        const label = target.element?.label ? `点「${target.element.label.slice(0, 10)}」` : '点这里';
        await s.deps.showMarker(target.point, kind === 'double_click' ? label.replace(/^点/u, '双击') : kind === 'right_click' ? label.replace(/^点/u, '右键') : label);
        await s.deps.sleep(MARKER_LEAD_MS);
      }
      await s.refreshWindows();
      // A context menu or popup in front: click into it as is. Bringing the main window
      // forward first (what an element click does) would close the menu.
      // Menus often have no capture bounds; then the same process as the window we work in decides.
      const popup = s.active && s.focus && s.active.hwnd !== s.focus.hwnd && !OWN_WINDOW.test(s.active.title)
        && (inside(target.point, s.active) || (!s.active.box && Boolean(s.active.processName) && s.active.processName === s.focus.processName))
        ? s.active
        : null;
      if (popup) {
        const error = await s.deps.input({ action: kind, coordinateSpace: 'native-screen', ...target.point, expectedForegroundHwnd: popup.hwnd });
        return s.afterAction(action, error
          ? { detail: `点击失败：${error}`, ok: false }
          : { detail: `已在弹出的「${popup.title || '菜单'}」里点击${target.element ? `「${target.element.label}」` : ` ${target.point.x},${target.point.y}`}。`, ok: true });
      }
      if (target.element) return s.afterAction(action, await s.deps.executeLoop(action, s.context()));
      if (s.focus && inside(target.point, s.focus)) await s.deps.focusWindow(s.focus);
      const error = await s.deps.input({ action: kind, coordinateSpace: 'native-screen', ...target.point, ...s.guardFor(target.point) });
      return s.afterAction(action, error ? { detail: `点击失败：${error}`, ok: false } : { detail: `已${kind === 'click' ? '点击' : kind === 'double_click' ? '双击' : '右键'}坐标 ${target.point.x},${target.point.y}。`, ok: true });
    })),
    tool('type_text', '输入文字（每次都会请用户确认）。可以先指定输入框编号，会先点它再输入。只输入，不会按回车；要发送或确认再用 press_keys。', {
      target: targetProperty('先点击的输入框（可选）'),
      text: { description: '要输入的文字', type: 'string' },
    }, ['text'], s.naming(async (args) => {
      const value = typeof args.text === 'string' ? args.text : '';
      if (!value) return { content: '需要 text。' };
      const rawTarget = text(args, 'target');
      const target = rawTarget ? s.resolveTarget(rawTarget) : null;
      if (target?.error) return { content: target.error, ok: false };
      if (!s.focus) return { content: '还不知道往哪个窗口输入，先 read_window。' };
      const action: LoopAction = { action: 'type_text', text: value, ...(target?.element ? { element: target.element.id } : {}) };
      const refusal = await s.authorize(action, target?.element?.label);
      if (refusal) return s.refused(refusal);
      await s.ensureWindows();
      if (target?.point && !target.element) {
        await s.deps.focusWindow(s.focus);
        const clickError = await s.deps.input({ action: 'click', coordinateSpace: 'native-screen', ...target.point, ...s.guardFor(target.point) });
        if (clickError) return s.afterAction(action, { detail: `点击输入框失败：${clickError}`, ok: false });
      }
      return s.afterAction(action, await s.deps.executeLoop(action, s.context()));
    })),
    tool('press_keys', '在当前窗口按键或快捷键，SendKeys 格式：{ENTER} 回车、{TAB}、{ESC}、{PGDN}、^a 是 Ctrl+A、%{F4} 是 Alt+F4、^c / ^v 复制粘贴。也可以写成 win+d、win+shift+s、ctrl+shift+esc 这样（带 Win 键的只能这样写，不需要先选窗口）。hold_seconds 是一直按住几秒再松开（“按住空格三秒”“同时按住 w 和 shift”，keys 写 w+shift）。很多事用快捷键比找按钮更稳。计算器这类一个个按钮输入的软件，直接按整串键（例如 "37*48="、"{ESC}12+5="），一次就算完，不要一个个点按钮。', {
      hold_seconds: { description: '可选：按住几秒（0.1–10）', type: 'number' },
      keys: { description: '例如 "{ENTER}"、"^f"、"%{TAB}"、"win+d"', type: 'string' },
    }, ['keys'], async (args) => {
      const plan = planKeyPress(text(args, 'keys'), Number(args.hold_seconds) || 0);
      if (!plan) return { content: '需要 keys。' };
      if (typeof plan === 'string') return { content: plan, ok: false };
      if (plan.kind === 'windows') {
        const pressed: LoopAction = { action: 'press_keys', keys: plan.keys };
        const refused = await s.authorize(pressed, undefined, plan.harmless ? { reason: '系统快捷键', risk: 'free' } : undefined);
        if (refused) return s.refused(refused);
        const error = await s.deps.input({ action: plan.holdMs ? 'hold_keys' : 'hotkey', holdMs: plan.holdMs, keys: plan.keys });
        return s.afterAction(pressed, error ? { detail: `按键失败：${error}`, ok: false } : { detail: `已按下 ${plan.keys}。`, ok: true });
      }
      const keys = plan.keys;
      if (!s.focus) return { content: '还不知道在哪个窗口按键，先 read_window 或 focus_window。', ok: false };
      const action: LoopAction = { action: 'press_keys', keys };
      const refusal = await s.authorize(action, undefined);
      if (refusal) return s.refused(refusal);
      await s.ensureWindows();
      if (plan.kind === 'hold') {
        await s.deps.focusWindow(s.focus);
        const error = await s.deps.input({ action: 'hold_keys', holdMs: plan.holdMs, keys: plan.names, ...(s.focus.hwnd > 0 ? { expectedForegroundHwnd: s.focus.hwnd } : {}) });
        return s.afterAction(action, error ? { detail: `按键失败：${error}`, ok: false } : { detail: `已按住 ${plan.names} ${plan.holdMs / 1000} 秒。`, ok: true });
      }
      return s.afterAction(action, await s.deps.executeLoop(action, s.context()));
    }),
    tool('scroll', '用鼠标滚轮滚动。target 是要滚动的区域（元素编号或坐标），不写就在当前窗口中间滚。amount 是滚几格（默认 5）。', {
      amount: { description: '滚几格，1-30，默认 5', type: 'number' },
      direction: { enum: ['up', 'down', 'left', 'right'], type: 'string' },
      target: targetProperty('在哪里滚（可选）'),
    }, ['direction'], async (args) => {
      const direction = text(args, 'direction') || 'down';
      const amount = Math.min(30, Math.max(1, Math.round(Number(args.amount) || 5)));
      const rawTarget = text(args, 'target');
      const target = rawTarget ? s.resolveTarget(rawTarget) : null;
      if (target?.error) return { content: target.error };
      const box = s.focus?.box;
      const point = target?.point ?? (box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null);
      if (!point) return { content: '不知道在哪里滚动，先 read_window，或给出 target。' };
      const action: LoopAction = { action: 'click', element: target?.element?.id ?? 0 };
      const refusal = await s.authorize(action, undefined, { reason: '任务范围内的滚动', risk: 'scope' });
      if (refusal) return s.refused(refusal);
      await s.ensureWindows();
      if (s.focus && inside(point, s.focus)) await s.deps.focusWindow(s.focus);
      const notches = direction === 'up' || direction === 'right' ? amount : -amount;
      const error = await s.deps.input({
        action: 'scroll', coordinateSpace: 'native-screen', horizontal: direction === 'left' || direction === 'right', notches, ...point, ...s.guardFor(point),
      });
      return s.afterAction({ action: 'press_keys', keys: `scroll:${direction}` }, error ? { detail: `滚动失败：${error}`, ok: false } : { detail: `已向${{ down: '下', left: '左', right: '右', up: '上' }[direction] ?? '下'}滚动 ${amount} 格。`, ok: true });
    }),
    tool('drag', [
      '按住鼠标从 from 拖到 to 再松开：拖文件、拖窗口标题栏、拖滑块、游戏里拖物品都用它。',
      'from / to 可以是最新清单里的编号，也可以是屏幕坐标 "x,y"；跨窗口拖动时，先读来源窗口记下坐标，再读目标窗口。',
    ].join(''), {
      from: targetProperty('从哪里开始拖'),
      to: targetProperty('拖到哪里'),
    }, ['from', 'to'], async (args) => {
      const from = s.resolveTarget(text(args, 'from'));
      const to = s.resolveTarget(text(args, 'to'));
      if (from.error || !from.point) return { content: from.error ?? '需要 from。' };
      if (to.error || !to.point) return { content: to.error ?? '需要 to。' };
      const fromLabel = from.element?.label ?? `${from.point.x},${from.point.y}`;
      const toLabel = to.element?.label ?? `${to.point.x},${to.point.y}`;
      const action: LoopAction = { action: 'click', element: from.element?.id ?? 0 };
      const intoTrash = TRASH_LABEL.test(toLabel);
      const refusal = await s.authorize(action, `${fromLabel} → ${toLabel}`, intoTrash
        ? { reason: '拖进回收站会删除文件', risk: 'confirm' }
        : { reason: '任务范围内的拖动', risk: 'scope' });
      if (refusal) return s.refused(refusal);
      await s.ensureWindows();
      if (s.focus && inside(from.point, s.focus)) await s.deps.focusWindow(s.focus);
      const error = await s.deps.input({
        action: 'drag', coordinateSpace: 'native-screen',
        fromX: from.point.x, fromY: from.point.y, toX: to.point.x, toY: to.point.y,
        steps: 24, ...s.guardFor(from.point, to.point),
      });
      return s.afterAction({ action: 'press_keys', keys: 'drag' }, error ? { detail: `拖动失败：${error}`, ok: false } : { detail: `已把「${fromLabel}」拖到「${toLabel}」。`, ok: true });
    }),
  ];
}
