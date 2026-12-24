import { resolveScreenWatchDataPath, type ScreenWatchDataPath } from '../life-companion/screen-watch/screenWatchDataPath';
import { liveWatchStore } from '../live-watch/liveWatchStore';
import { booleanArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// Which cloud service the user has already agreed to send watch-along pictures to.
const AGREED_KEY = 'desktop-pet.watch-along-agreed.v1';

function agreedService() {
  try {
    return window.localStorage.getItem(AGREED_KEY) ?? '';
  } catch {
    return '';
  }
}

function noteAgreed(path: ScreenWatchDataPath) {
  if (path.kind !== 'cloud') return;
  try {
    window.localStorage.setItem(AGREED_KEY, path.host);
  } catch { /* asked again next time */ }
}

/** What she will see and where the pictures go (outside review 12-24: the card only said "看屏幕"). */
export function watchAlongApproval(path: ScreenWatchDataPath) {
  const where = path.kind === 'cloud'
    ? `画面会发给云端视觉模型（${path.host}）`
    : path.kind === 'local' ? `画面只发给你自己的视觉模型（${path.host}）` : '视觉模型还没设置好，只能听声音';
  return {
    detail: [
      '我会看你最前面的窗口、听电脑里的声音，偶尔说一句，随时可以停。',
      path.kind === 'off' ? '' : '刚开始如果最前面还不是视频窗口（比如你正在跟我聊天），会先看整个屏幕，屏幕上别的窗口也会看到；你点到视频窗口后，就只看那个窗口。',
      `${where}。`,
    ].filter(Boolean).join(''),
    // "今天都允许" does not cover the first time: a picture that was sent cannot be taken back.
    irreversible: path.kind === 'cloud' && agreedService() !== path.host,
    title: path.kind === 'off' ? `开始一起看视频：${where}` : `开始一起看视频：刚开始可能看到整个屏幕，${where}`,
  };
}

export const watchAlong: PlatformCapability = {
  args: [{ description: 'true to start watching a video together now, false to stop.', key: 'on', required: true, type: 'boolean' }],
  description: 'Start or stop watching a video together in real time (“陪我看视频”“一起看这个”/“不看了”): she sees the screen, hears the system sound and now and then says a short line. Only when the user asks for it; starting is their consent.',
  describe: (args) => (booleanArg(args, 'on') === false ? '停止一起看视频' : '开始一起看视频：角色会看屏幕、听电脑里的声音，偶尔说一句，随时可以停'),
  group: '生活陪伴',
  id: 'life_companion.watch_along',
  risk: 'change',
  // Starting is asked in run(), which knows where the pictures go; stopping never is.
  confirmWhen: () => false,
  run: async (context, args) => {
    const on = booleanArg(args, 'on');
    if (on === null) return { ok: false, text: '需要说明是开始还是停止一起看。' };
    if (!on) return { ok: true, text: liveWatchStore.stop() ? '已停止一起看。' : '现在没有在一起看。' };
    if (liveWatchStore.getState().active) return { ok: true, text: '已经在一起看了。' };
    if (!context.requestApproval) return { ok: false, text: '一起看要先问过用户，请在聊天里说。' };
    const path = resolveScreenWatchDataPath(context.configRef.current.settings);
    if (!await context.requestApproval(watchAlongApproval(path))) return { ok: false, text: '用户没有同意，没有开始。不要再重复请求，直接告诉用户。' };
    noteAgreed(path);
    liveWatchStore.start('video');
    return { ok: true, text: '已开始一起看：会看屏幕、听电脑里的声音，大多数时候安静看着，偶尔说一句。想停就说“不看了”，或点桌宠下面的停止。' };
  },
  title: '开始或停止一起看视频',
};
