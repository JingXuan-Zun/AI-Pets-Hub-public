import { computerControl, TEST_MODE_NOTE } from './computerControlTypes';
import { numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// "帮我把电脑关静音" (12-24, user, from the phone): the volume of the whole computer. Her own reading
// voice is something else (voice.* and the settings). Undone in a second, so it never asks.

const ACTIONS = ['mute', 'unmute', 'set', 'up', 'down', 'status', 'outputs', 'use_output', 'mic_mute', 'mic_unmute'];
const stateText = (state: { level?: number; muted?: boolean }) => (state.muted ? `静音中（音量停在 ${state.level}%）` : `有声音，音量 ${state.level}%`);

async function runOutput(action: string, device: string) {
  const result = await computerControl({ action: action === 'outputs' ? 'outputs' : 'use_output', device, kind: 'audioOutput' });
  const list = (result.outputs ?? []).map((output) => `${output.name}${output.current ? '（现在用的）' : ''}`).join('；');
  if (action === 'outputs' && result.ok) return { ok: true, text: `能出声的：${list || '没有'}。` };
  if (result.error === 'no-such-output') return { ok: false, text: `没有找到「${device}」，可能没插上或没连上蓝牙。现在能用的：${list || '没有'}。` };
  if (result.error === 'several') return { ok: false, text: `对得上的不止一个：${list}。问用户是哪个。` };
  if (!result.ok) return { ok: false, text: `没换成：${result.error ?? '未知原因'}` };
  return { ok: true, text: result.already ? `本来就是从「${result.used}」出声。` : `换好了，声音从「${result.used}」出。${result.dryRun ? TEST_MODE_NOTE : ''}有的软件要重新播放一次才跟着换。` };
}

async function runMicrophone(on: boolean) {
  const result = await computerControl({ action: 'microphone', kind: 'appAudio', on });
  if (!result.ok) return { ok: false, text: `没成功：${result.error ?? '可能没有麦克风'}` };
  return { ok: true, text: `麦克风${result.already ? '本来就' : '已经'}${on ? '开着' : '静音'}了。${result.dryRun ? TEST_MODE_NOTE : ''}${on ? '' : '静音以后我也听不到用户说话，要恢复得打字或从手机上说。'}` };
}

async function runAppVolume(app: string, action: string, percent: number | null) {
  const everything = /^(?:全部|所有|all)$/iu.test(app);
  const result = await computerControl({ action: 'app', app: everything ? '' : app, kind: 'appAudio', ...(action === 'status' || everything ? {} : { change: action }), ...(percent === null ? {} : { percent }) });
  const list = (result.apps ?? []).map((entry) => `${entry.label} ${entry.muted ? '静音' : `${entry.level}%`}${entry.playing ? '（正在出声）' : ''}`).join('，');
  if (result.error === 'no-app') return { ok: false, text: `「${app}」现在没有声音可以调（要它放过声音才会出现）。有声音的：${list || '没有'}。` };
  if (result.error === 'several') return { ok: false, text: `对得上的不止一个：${list}。问用户是哪个。` };
  if (!result.ok) return { ok: false, text: `没调成：${result.error ?? '未知原因'}` };
  return { ok: true, text: action === 'status' || everything ? `${list || '现在没有软件在用声音'}。` : `调好了（已经核对过，不用再查）：${list}。${result.dryRun ? TEST_MODE_NOTE : ''}` };
}

export const VOLUME_CAPABILITIES: PlatformCapability[] = [
  {
    args: [
      { description: 'mute 静音，unmute 取消静音，set 调到 percent，up / down 调大 / 调小（不写 percent 就是 10），status 只看现在多大声，outputs 看有哪些耳机 / 音箱，use_output 换到 device 出声，mic_mute / mic_unmute 麦克风静音 / 恢复。', enumValues: ACTIONS, key: 'action', required: true, type: 'string' },
      { description: 'set：调到百分之几（0–100）；up / down：调多少。', key: 'percent', type: 'number' },
      { description: '只动某一个软件的声音：软件名，例如“浏览器”“QQ音乐”。不写就是整台电脑。配合 mute、unmute、set、up、down、status。', key: 'app', type: 'string' },
      { description: 'use_output：换到哪个，用户怎么说就怎么写，例如“耳机”“音箱”“Realtek”。', key: 'device', type: 'string' },
    ],
    description: [
      'The volume of the whole computer (the speaker icon in the taskbar): “把电脑静音”“关静音”“别出声了，电脑也静音”“取消静音”“电脑音量调到 30”“声音开大点”“现在音量多少”, and which device it comes out of: “换成耳机”“声音从音箱出”. One program only: “把浏览器的声音关小”“游戏静音”“现在哪些软件有声音” (app). The microphone: “把我的麦克风静音”.',
      'Works the same when the user asks from the phone. “把电脑关静音”“关个静音” mean: make it silent (mute); “关掉静音”“取消静音” mean unmute.',
      'This also silences your own voice on this computer. Only your reading voice (“你别念了”“你说话小声点”) is a different thing: use the voice tools or settings. Never use commands or the taskbar for the volume.',
    ].join(' '),
    describe: (args) => {
      const action = stringArg(args, 'action');
      const percent = numberArg(args, 'percent');
      const app = stringArg(args, 'app');
      if (action === 'mic_mute' || action === 'mic_unmute') return action === 'mic_mute' ? '麦克风静音' : '打开麦克风';
      if (app && action !== 'use_output' && action !== 'outputs') return action === 'status' ? `看「${app}」的音量` : `「${app}」${{ down: '调小', mute: '静音', set: `音量调到 ${percent ?? '?'}%`, unmute: '取消静音', up: '调大' }[action] ?? ''}`;
      if (action === 'mute') return '把电脑静音';
      if (action === 'unmute') return '取消电脑静音';
      if (action === 'set') return `把电脑音量调到 ${percent ?? '?'}%`;
      if (action === 'up' || action === 'down') return `把电脑音量调${action === 'up' ? '大' : '小'} ${percent ?? 10}%`;
      if (action === 'use_output') return `声音换到「${stringArg(args, 'device') || '?'}」出`;
      return action === 'outputs' ? '看有哪些耳机和音箱' : '看电脑音量';
    },
    group: '电脑',
    id: 'volume.control',
    risk: 'change',
    confirmWhen: () => false,
    run: async (_context, args) => {
      if (/output/u.test(stringArg(args, 'action'))) return runOutput(stringArg(args, 'action'), stringArg(args, 'device'));
      if (/^mic_/u.test(stringArg(args, 'action'))) return runMicrophone(stringArg(args, 'action') === 'mic_unmute');
      if (stringArg(args, 'app')) return runAppVolume(stringArg(args, 'app'), stringArg(args, 'action'), numberArg(args, 'percent'));
      const volume = typeof window === 'undefined' ? undefined : window.desktopPetShell?.volumeControl;
      if (!volume) return { ok: false, text: '只有桌面版能调电脑音量。' };
      const action = stringArg(args, 'action');
      if (!ACTIONS.includes(action)) return { ok: false, text: `action 只能是 ${ACTIONS.join('、')}。` };
      const percent = numberArg(args, 'percent');
      const result = await volume({ action: action as 'status', ...(percent === null ? {} : { percent }) });
      if (!result.ok) return { ok: false, text: `没调成：${result.error ?? '未知原因'}` };
      return { ok: true, text: `${action === 'status' ? '现在' : '调好了（已经核对过，不用再查），电脑现在'}：${stateText(result)}。${result.dryRun ? '【测试模式，没有真的改】' : ''}` };
    },
    title: '电脑音量 / 静音 / 换耳机音箱',
  },
];
