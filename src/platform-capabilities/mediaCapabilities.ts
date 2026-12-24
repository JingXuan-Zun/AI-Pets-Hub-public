import { computerControl, TEST_MODE_NOTE, type MediaPlayerState } from './computerControlTypes';
import { stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// "暂停""下一首" for whatever plays on the computer, in any program or browser tab (12-24). It used to
// take looking for the player's window and its button. Undone in a second: never asks.

const TITLES: Record<string, string> = { next: '切到下一首', pause: '暂停播放', play: '继续播放', previous: '切到上一首', status: '看现在在放什么' };

/** "QQMusic.exe" / "Chrome.GEQ2…" → a name she can say. */
const appName = (app: string) => app.split(/[.!_]/u)[0] || app;
const playerText = (player: MediaPlayerState) => `${player.title ? `「${player.title}」${player.artist ? `（${player.artist}）` : ''}` : '没有标题的内容'}，${player.status === 'Playing' ? '正在放' : '停着'}，在 ${appName(player.app)} 里`;

const media: PlatformCapability = {
  args: [{ description: 'play 继续放，pause 暂停，next 下一首，previous 上一首，status 看现在在放什么。', enumValues: Object.keys(TITLES), key: 'action', required: true, type: 'string' }],
  description: [
    'Controls what is already playing on the computer, music or video, in any player or browser tab: “暂停”“继续放”“下一首”“切歌”“上一首”“这是什么歌”. Also from the phone.',
    'It cannot start a particular song: for that open the player or a page. If nothing is listed as playing, some old players do not report themselves; then look at the player\'s window.',
  ].join(' '),
  describe: (args) => TITLES[stringArg(args, 'action')] ?? '控制播放',
  confirmWhen: () => false,
  group: '电脑',
  id: 'media.control',
  risk: 'change',
  run: async (_context, args) => {
    const action = stringArg(args, 'action');
    if (!TITLES[action]) return { ok: false, text: `action 只能是 ${Object.keys(TITLES).join('、')}。` };
    const result = await computerControl({ action, kind: 'media' });
    const now = (result.players ?? []).map(playerText).join('；');
    if (action === 'status' && result.ok) return { ok: true, text: now ? `现在：${now}。` : '现在没有在放的东西。' };
    if (result.error === 'no-player') return { ok: false, text: '没有软件在放东西（有的老播放器不会登记，要看它的窗口）。' };
    if (result.already) return { ok: true, text: `本来就${action === 'pause' ? '没有在放' : '正在放'}：${now}。` };
    if (!result.ok) return { ok: false, text: `没成功：${result.error ?? '播放器没有接受'}。${now ? `现在：${now}。` : ''}` };
    if (result.dryRun) return { ok: true, text: `${TITLES[action]}。${TEST_MODE_NOTE}` };
    return result.reached
      ? { ok: true, text: `好了（已经核对过，不用再查）。现在：${now}。` }
      : { ok: true, text: `播放器收到了，但还没看到变化。现在：${now}。照实说，不要说已经换好了。` };
  },
  title: '播放 / 暂停 / 切歌',
};

export const MEDIA_CAPABILITIES: PlatformCapability[] = [media];
