import { computerControl, TEST_MODE_NOTE } from './computerControlTypes';
import { numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// "屏幕太亮了" (12-24): the laptop's own screen and monitors on a cable. Never asks.

const ACTIONS = ['set', 'up', 'down', 'status'];
const SCREENS: Record<string, string> = { builtin: '笔记本屏幕', external: '外接屏幕' };

const brightness: PlatformCapability = {
  args: [
    { description: 'set 调到 percent，up / down 调亮 / 调暗（不写 percent 就是 20），status 只看现在多亮。', enumValues: ACTIONS, key: 'action', required: true, type: 'string' },
    { description: 'set：调到百分之几（0–100）；up / down：调多少。', key: 'percent', type: 'number' },
    { description: '只调哪块屏：builtin 笔记本屏幕，external 外接屏幕。用户没说哪块就不填，全部一起调。', enumValues: ['builtin', 'external'], key: 'screen', type: 'string' },
  ],
  description: 'Screen brightness of this computer: “屏幕太亮了”“调暗一点”“亮度调到 50”“外接屏调亮点”“现在多亮”. Not the look of the app itself (themes are settings).',
  describe: (args) => {
    const action = stringArg(args, 'action');
    const percent = numberArg(args, 'percent');
    const where = SCREENS[stringArg(args, 'screen')] ?? '屏幕';
    if (action === 'set') return `把${where}亮度调到 ${percent ?? '?'}%`;
    if (action === 'up' || action === 'down') return `把${where}调${action === 'up' ? '亮' : '暗'} ${percent ?? 20}%`;
    return '看屏幕亮度';
  },
  confirmWhen: () => false,
  group: '电脑',
  id: 'screen.brightness',
  risk: 'change',
  run: async (_context, args) => {
    const action = stringArg(args, 'action');
    if (!ACTIONS.includes(action)) return { ok: false, text: `action 只能是 ${ACTIONS.join('、')}。` };
    const result = await computerControl({ action, kind: 'brightness', percent: numberArg(args, 'percent'), screen: stringArg(args, 'screen') });
    const now = (result.screens ?? []).map((screen) => `${screen.name} ${screen.target ?? screen.level}%`).join('，');
    if (result.error === 'no-screen') return { ok: false, text: '这台电脑的屏幕都不让软件调亮度，只能按显示器上的按钮。' };
    if (result.error === 'no-such-screen') return { ok: false, text: `没有能调的那块屏幕。能调的：${now}。` };
    if (!result.ok) return { ok: false, text: `没调成：${result.error ?? '屏幕没有接受'}。` };
    return { ok: true, text: `${action === 'status' ? '现在' : '调好了（已经核对过，不用再查），现在'}：${now}。${result.missed?.length ? `${result.missed.join('、')}没有听话，照实告诉用户。` : ''}${result.dryRun ? TEST_MODE_NOTE : ''}` };
  },
  title: '屏幕亮度',
};

export const BRIGHTNESS_CAPABILITIES: PlatformCapability[] = [brightness];
