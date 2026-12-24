import { booleanArg, numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability, PlatformCapabilityArgs } from './platformCapabilityTypes';

// "帮我关电脑" (12-03, user). Shutdown and restart are asked every time on a card (not covered by
// "今天都允许"), always with a countdown that Windows announces and that can be cancelled
// ("别关了"). 12-04 user: "关机" with no time waits 10 s, not a minute (the card already asked). Unsaved documents stop it until the user says to go ahead. Sleep loses
// nothing: no card. Works on any Windows PC and for every character. Running commands stays
// blocked for shutdown (run_command); this is the one safe door.

/** "关机" with no time: 10 s after the card is answered (12-04, user). */
export const DEFAULT_POWER_SECONDS = 10;
const MIN_SECONDS = 10;
const MAX_SECONDS = 24 * 60 * 60;

/** Minutes until "HH:MM" (today, or tomorrow when it has passed). */
export function minutesUntil(clock: string, now = new Date()) {
  const match = /^(\d{1,2})[:：点](\d{1,2})?/u.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours > 23 || minutes > 59) return null;
  const target = new Date(now);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return Math.ceil((target.getTime() - now.getTime()) / 60_000);
}

/** The countdown in seconds the call asks for (10 s when no time is given, never less). */
export function powerDelaySeconds(args: PlatformCapabilityArgs, now = new Date()) {
  const at = stringArg(args, 'at');
  const fromClock = at ? minutesUntil(at, now) : null;
  const minutes = numberArg(args, 'minutes');
  const seconds = numberArg(args, 'seconds');
  const asked = fromClock !== null ? fromClock * 60 : minutes !== null ? minutes * 60 : seconds ?? DEFAULT_POWER_SECONDS;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(asked)));
}

/** "10 秒" / "30 分钟" / "1 小时 20 分钟". */
export function durationText(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟` : `${minutes / 60} 小时`;
}

const clockText = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const actionOf = (args: PlatformCapabilityArgs) => stringArg(args, 'action');
const kindText = (action: string) => (action === 'restart' ? '重启' : '关机');

const POWER_TIME = '(?:(?:过|等)?[\\d零一二两三四五六七八九十半]+(?:个)?(?:秒钟?|分钟|小时|点半?|点钟?)(?:以?后|之后)?|现在|马上|立刻|直接)?';
const PLAIN_POWER_REQUEST: Record<string, RegExp> = {
  restart: new RegExp(`^(?:请|麻烦)?(?:你)?${POWER_TIME}(?:帮我|给我)?(?:把|将)?(?:电脑|计算机)?${POWER_TIME}(?:重启|重新启动)(?:一下|下)?(?:电脑|计算机)?(?:吧|啊|呀|哈|了)?$`, 'u'),
  shutdown: new RegExp(`^(?:请|麻烦)?(?:你)?${POWER_TIME}(?:帮我|给我)?(?:(?:把|将)?(?:电脑|计算机)?${POWER_TIME}(?:关机|关一下机|关个机)|(?:把|将)?(?:电脑|计算机)${POWER_TIME}(?:关了|关掉|关上|关一下)|(?:关|关掉|关闭)(?:一下)?(?:电脑|计算机))(?:吧|啊|呀|哈|了)?$`, 'u'),
};

/** The whole message is a request to do exactly this, not a sentence that mentions it. */
export function plainlyAsksForPower(request: string | undefined, action: string) {
  const text = (request ?? '').replace(/[\s，,。.！!～~]/gu, '');
  return Boolean(PLAIN_POWER_REQUEST[action]?.test(text));
}

export const POWER_CAPABILITIES: PlatformCapability[] = [
  {
    args: [
      { description: 'shutdown 关机，restart 重启，sleep 睡眠，lock 锁屏，cancel 取消已经安排的关机/重启，status 看有没有安排。', enumValues: ['shutdown', 'restart', 'sleep', 'lock', 'cancel', 'status'], key: 'action', required: true, type: 'string' },
      { description: 'shutdown/restart：多少分钟后。用户没说时间就都不填（默认 10 秒后）。', key: 'minutes', type: 'number' },
      { description: 'shutdown/restart：多少秒后（最少 10），用户说了秒数才用。', key: 'seconds', type: 'number' },
      { description: 'shutdown/restart：几点，例如 "23:00"（代替 minutes）。', key: 'at', type: 'string' },
      { description: 'Only after the user said to go ahead although documents are unsaved.', key: 'ignore_unsaved', type: 'boolean' },
    ],
    description: [
      'Shut down, restart, sleep or lock this computer, or cancel a planned shutdown: “帮我关电脑”“半小时后关机”“11点关机”“重启一下”“让电脑睡觉”“锁屏”“别关了”.',
      'After locking you can no longer see or use the desktop until it is unlocked: do everything else first.',
      'Shutdown/restart always come with a countdown (10 seconds when the user gave no time); unless the user plainly asked for it, a card asks first; tell the user when it will happen and that “别关了” cancels it.',
      'If it reports unsaved documents, tell the user which ones and ask; only call again with ignore_unsaved=true when they say to shut down anyway.',
    ].join(' '),
    describe: (args) => {
      const action = actionOf(args);
      if (action === 'shutdown' || action === 'restart') {
        const seconds = powerDelaySeconds(args);
        return `${durationText(seconds)}后${kindText(action)}${seconds >= 60 ? `（约 ${clockText(Date.now() + seconds * 1000)}）` : ''}。到点前 Windows 会提示，跟她说“别关了”能取消`;
      }
      return action === 'sleep' ? '让电脑睡眠' : action === 'lock' ? '锁屏' : action === 'cancel' ? '取消关机' : '看有没有安排关机';
    },
    // The user's own plain "关机" is the yes (12-22): the countdown and “别关了” remain. Anything less
    // clear, and going on despite unsaved documents, still asks.
    // Locking loses nothing, but in the middle of their work only when they said so.
    confirmWhen: (args, request) => (actionOf(args) === 'lock' && !/锁/u.test(request ?? '')) || (actionOf(args) === 'shutdown' || actionOf(args) === 'restart')
      && (booleanArg(args, 'ignore_unsaved') === true || !plainlyAsksForPower(request, actionOf(args))),
    irreversible: (args) => actionOf(args) === 'shutdown' || actionOf(args) === 'restart',
    group: '电脑',
    id: 'power.control',
    risk: 'change',
    run: async (_context, args) => {
      const power = typeof window === 'undefined' ? undefined : window.desktopPetShell?.powerControl;
      if (!power) return { ok: false, text: '只有桌面版能关电脑。' };
      const action = actionOf(args);
      if (action === 'shutdown' || action === 'restart') {
        const seconds = powerDelaySeconds(args);
        const result = await power({ action, delaySeconds: seconds, ignoreUnsaved: booleanArg(args, 'ignore_unsaved') === true });
        if (!result.ok && result.reason === 'unsaved') {
          return { ok: false, text: `还没${kindText(action)}：这些窗口像是有没保存的东西：${(result.unsaved ?? []).join('；')}。告诉用户，问要不要先保存；用户说不管、直接${kindText(action)}，再调用一次并加 ignore_unsaved=true。` };
        }
        if (!result.ok) return { ok: false, text: `没能安排${kindText(action)}：${result.error ?? '未知原因'}` };
        return { ok: true, text: `已安排：${durationText(seconds)}后${kindText(action)}（约 ${clockText(result.at ?? Date.now() + seconds * 1000)}）${result.dryRun ? '【测试模式，不会真的执行】' : ''}。告诉用户时间，并说想取消就说“别关了”。` };
      }
      if (action === 'cancel') {
        const result = await power({ action: 'cancel' });
        if (!result.ok) return { ok: false, text: `取消没成功：${result.error ?? '未知原因'}` };
        return { ok: true, text: result.cancelled ? '取消了，电脑不会关。' : '本来就没有安排关机或重启。' };
      }
      if (action === 'sleep') {
        const result = await power({ action: 'sleep' });
        return result.ok ? { ok: true, text: `电脑几秒后进入睡眠${result.dryRun ? '【测试模式，不会真的执行】' : ''}，动一下鼠标或按电源键就能唤醒。` } : { ok: false, text: `没能睡眠：${result.error ?? '未知原因'}` };
      }
      if (action === 'lock') {
        const result = await power({ action: 'lock' });
        return result.ok ? { ok: true, text: `两秒后锁屏${result.dryRun ? '【测试模式，不会真的执行】' : ''}，开着的东西都还在。` } : { ok: false, text: `没能锁屏：${result.error ?? '未知原因'}` };
      }
      if (action === 'status') {
        const result = await power({ action: 'status' });
        const planned = result.scheduled;
        return { ok: true, text: planned ? `已安排约 ${clockText(planned.at)} ${kindText(planned.kind)}。` : '现在没有安排关机或重启（只知道我安排的）。' };
      }
      return { ok: false, text: 'action 只能是 shutdown、restart、sleep、lock、cancel、status。' };
    },
    title: '关机 / 重启 / 睡眠 / 锁屏',
  },
];
