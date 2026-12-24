import { computerControl, TEST_MODE_NOTE, type ComputerControlResult } from './computerControlTypes';
import { numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability, PlatformCapabilityArgs, PlatformCapabilityContext, PlatformCapabilityResult } from './platformCapabilityTypes';

// Projection, resolution, refresh rate, screens off, wallpaper (12-25). Plainly asked for, so no card
// before; after a change that could leave the screen black there is one ("画面正常吗"), and without an
// answer it goes back by itself.

const PROJECTIONS: Record<string, string> = { clone: '复制画面', extend: '扩展屏幕', external: '只用外接屏', internal: '只用电脑自己的屏幕' };
const TITLES: Record<string, string> = { projection: '切换投影方式', refresh_rate: '改刷新率', resolution: '改分辨率', screens_off: '关掉显示器', status: '看屏幕设置', wallpaper: '换壁纸' };
const KEEP_CARD_MS = 20_000;

/** "1920x1080", "1080p", "2K", "4K". */
export function parseResolution(text: string) {
  const size = /(\d{3,5})\s*[x×*✕]\s*(\d{3,5})/iu.exec(text);
  if (size) return { height: Number(size[2]), width: Number(size[1]) };
  const names: Record<string, [number, number]> = { '1080': [1920, 1080], '1440': [2560, 1440], '2160': [3840, 2160], '2k': [2560, 1440], '4k': [3840, 2160], '720': [1280, 720] };
  const named = names[/(?:720|1080|1440|2160|2k|4k)/iu.exec(text)?.[0].toLowerCase() ?? ''];
  return named ? { height: named[1], width: named[0] } : null;
}

async function keepOrGoBack(context: PlatformCapabilityContext, result: ComputerControlResult, done: string): Promise<PlatformCapabilityResult> {
  if (!result.needsKeep) return { ok: true, text: done };
  const kept = context.requestApproval
    ? await context.requestApproval({ detail: `${done}\n看得到、没有问题就点允许。没有回答的话会自动换回原来的。`, irreversible: true, timeoutMs: KEEP_CARD_MS, title: '画面正常，保留现在的显示设置' })
    : false;
  if (kept) {
    const stayed = await computerControl({ action: 'keep', kind: 'display' });
    return stayed.ok ? { ok: true, text: `${done}用户确认了，保留。` } : { ok: false, text: '等得太久，已经自动换回原来的设置了。要的话再说一次。' };
  }
  await computerControl({ action: 'undo', kind: 'display' });
  return { ok: false, text: '用户没有确认画面正常，已经换回原来的设置。' };
}

async function changeMode(context: PlatformCapabilityContext, args: PlatformCapabilityArgs): Promise<PlatformCapabilityResult> {
  const action = stringArg(args, 'action');
  const size = action === 'resolution' ? parseResolution(stringArg(args, 'value')) : null;
  const hz = action === 'refresh_rate' ? Number(/\d{2,3}/u.exec(stringArg(args, 'value'))?.[0] ?? numberArg(args, 'value')) : undefined;
  if (action === 'resolution' && !size) return { ok: false, text: 'value 要写成 1920x1080 这样。' };
  if (action === 'refresh_rate' && !hz) return { ok: false, text: 'value 要写刷新率，例如 165。' };
  const result = await computerControl({ action: 'mode', height: size?.height, hz, kind: 'display', screen: stringArg(args, 'screen'), width: size?.width });
  const mode = result.now ? `${result.now.width}x${result.now.height}、${result.now.hz} Hz` : '';
  if (result.error === 'no-screen') return { ok: false, text: '没有那块屏幕。' };
  if (result.error === 'no-mode') return { ok: false, text: `${result.used}不支持这个设置，现在是 ${mode}。它支持：${result.choices?.join('、') || '只有现在这个'}。` };
  if (result.already) return { ok: true, text: `${result.used}本来就是 ${mode}。` };
  if (!result.ok) return { ok: false, text: `没改成：${result.error ?? '屏幕没有接受'}${mode ? `，现在是 ${mode}` : ''}。` };
  if (result.dryRun) return { ok: true, text: `${result.used}改成 ${mode}。${TEST_MODE_NOTE}` };
  return keepOrGoBack(context, result, `${result.used}现在是 ${mode}。`);
}

const screenSettings: PlatformCapability = {
  args: [
    { description: 'projection 投影方式，resolution 分辨率，refresh_rate 刷新率，screens_off 关掉显示器（电脑继续开着），wallpaper 换桌面壁纸，status 看现在的分辨率和刷新率。', enumValues: Object.keys(TITLES), key: 'action', required: true, type: 'string' },
    { description: 'projection：internal 只用电脑自己的屏幕，external 只用外接屏，clone 复制，extend 扩展。resolution：如 1920x1080。refresh_rate：如 165。wallpaper：图片文件的完整路径（先用 files 找到它），或 previous 换回上一张。', key: 'value', type: 'string' },
    { description: '哪块屏幕：主屏（默认）、副屏、1、2…（从左数）。只对 resolution 和 refresh_rate 有用。', key: 'screen', type: 'string' },
  ],
  confirmWhen: () => false,
  describe: (args) => {
    const action = stringArg(args, 'action');
    const value = stringArg(args, 'value');
    if (action === 'projection') return `投影方式换成${PROJECTIONS[value] ?? value}`;
    if (action === 'resolution' || action === 'refresh_rate') return `${stringArg(args, 'screen') || '屏幕'}${action === 'resolution' ? '分辨率' : '刷新率'}改成 ${value}`;
    return TITLES[action] ?? '屏幕设置';
  },
  description: 'Screens of this computer: “只用外接屏”“把画面复制到电视上”“分辨率调成 1920x1080”“刷新率调到 165”“关掉显示器，电脑别关”“把这张图设成桌面壁纸”“壁纸换回来”. Only when the user asks. After changing projection, resolution or refresh rate the user is asked whether the picture is fine; otherwise it goes back by itself. Brightness is the brightness tool; locking is the power tool.',
  group: '电脑',
  id: 'screen.settings',
  risk: 'change',
  run: async (context, args) => {
    const action = stringArg(args, 'action');
    const value = stringArg(args, 'value').trim();
    if (action === 'resolution' || action === 'refresh_rate') return changeMode(context, args);
    if (action === 'projection') {
      if (!PROJECTIONS[value]) return { ok: false, text: `value 只能是 ${Object.keys(PROJECTIONS).join('、')}。` };
      const result = await computerControl({ action, kind: 'display', value });
      if (result.already) return { ok: true, text: `本来就是${PROJECTIONS[value]}。` };
      if (!result.ok) return { ok: false, text: `没切成：${result.error ?? '可能没有接第二块屏幕'}` };
      return result.dryRun ? { ok: true, text: `${PROJECTIONS[value]}。${TEST_MODE_NOTE}` } : keepOrGoBack(context, result, `已经${PROJECTIONS[value]}。`);
    }
    if (action === 'screens_off') {
      const result = await computerControl({ action, kind: 'display' });
      return result.ok ? { ok: true, text: `三秒后屏幕变黑，电脑继续开着，动一下鼠标就亮。${result.dryRun ? TEST_MODE_NOTE : ''}` } : { ok: false, text: `没关成：${result.error ?? '未知原因'}` };
    }
    if (action === 'wallpaper') {
      if (!value) return { ok: false, text: 'value 要写图片文件的完整路径，或 previous。' };
      const result = await computerControl({ action, kind: 'display', value });
      if (result.error === 'no-previous') return { ok: false, text: '没有我换掉的上一张壁纸可以换回。' };
      return result.ok ? { ok: true, text: `壁纸换好了。想换回来就说“壁纸换回来”。${result.dryRun ? TEST_MODE_NOTE : ''}` } : { ok: false, text: `没换成：${result.error ?? '未知原因'}` };
    }
    if (action !== 'status') return { ok: false, text: `action 只能是 ${Object.keys(TITLES).join('、')}。` };
    const result = await computerControl({ action, kind: 'display' });
    if (!result.ok) return { ok: false, text: `没读到：${result.error ?? '未知原因'}` };
    return { ok: true, text: `${(result.displays ?? []).map((display) => `${display.primary ? '主屏' : '副屏'} ${display.now.width}x${display.now.height}、${display.now.hz} Hz`).join('；')}。投影方式：${PROJECTIONS[result.projection ?? ''] ?? '只有一块屏幕'}。` };
  },
  title: '屏幕设置 / 投影 / 壁纸',
};

export const SCREEN_SETTINGS_CAPABILITIES: PlatformCapability[] = [screenSettings];
