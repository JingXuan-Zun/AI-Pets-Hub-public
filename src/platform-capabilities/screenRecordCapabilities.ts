import { desktopShellRuntimeCaptureSources } from '../life-companion/screen-watch/screenWatchCaptureSources';
import { recordingState, startScreenRecording, stopScreenRecording } from '../screen-recording/screenRecorder';
import { pickScreens, pickWindow } from './imageSendCapabilities';
import { booleanArg, numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// "把屏幕录下来" (12-25). Asked for in the user's own words it starts at once; on her own idea it asks.

const DEFAULT_MINUTES = 30;
const MAX_MINUTES = 180;
const TITLES: Record<string, string> = { start: '开始录屏', status: '看录屏情况', stop: '停止录屏' };
const lengthText = (seconds: number) => (seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`);

const record: PlatformCapability = {
  args: [
    { description: 'start 开始录，stop 停止并存好，status 看还在不在录。', enumValues: Object.keys(TITLES), key: 'action', required: true, type: 'string' },
    { description: 'start：录哪块屏幕，primary 主屏（默认）或 secondary 副屏。', enumValues: ['primary', 'secondary'], key: 'screen', type: 'string' },
    { description: 'start：只录这个窗口（标题或程序名），不写就录整块屏幕。', key: 'window', type: 'string' },
    { description: 'start：要不要录电脑的声音，默认要。不录麦克风。', key: 'sound', type: 'boolean' },
    { description: `start：最多录几分钟，默认 ${DEFAULT_MINUTES}，最多 ${MAX_MINUTES}。`, key: 'minutes', type: 'number' },
  ],
  confirmWhen: (args, request) => stringArg(args, 'action') === 'start' && !/录/u.test(request ?? ''),
  describe: (args) => (stringArg(args, 'action') === 'start' ? `开始录屏${stringArg(args, 'window') ? `：${stringArg(args, 'window')}` : ''}，存在这台电脑的“视频”文件夹` : TITLES[stringArg(args, 'action')] ?? '录屏'),
  description: 'Record the screen into a video file on this computer: “把屏幕录下来”“录一下这个游戏”“停止录屏”. With the computer\'s sound, without the microphone. Only when the user asks. Tell them when it starts and that “停止录屏” ends it. For one picture use the picture tool.',
  group: '电脑',
  id: 'screen.record',
  risk: 'change',
  run: async (_context, args) => {
    const action = stringArg(args, 'action');
    if (action === 'status') {
      const state = recordingState();
      return { ok: true, text: state ? `正在录${state.label}，录了 ${lengthText(state.seconds)}，最多还能录 ${state.leftMinutes} 分钟。` : '现在没有在录屏。' };
    }
    if (action === 'stop') {
      const result = await stopScreenRecording();
      if (!result) return { ok: false, text: '现在没有在录屏。' };
      return result.ok ? { ok: true, text: `录好了：${result.path}，${lengthText(result.seconds ?? 0)}，${Math.max(1, Math.round((result.sizeBytes ?? 0) / 1024 / 1024))} MB。用户要看可以用 files 的 open_file 打开。` } : { ok: false, text: `没有录成：${result.error ?? '未知原因'}` };
    }
    if (action !== 'start') return { ok: false, text: `action 只能是 ${Object.keys(TITLES).join('、')}。` };
    if (recordingState()) return { ok: false, text: '已经在录了，要重新录就先停止。' };
    const sources = await desktopShellRuntimeCaptureSources();
    const wanted = stringArg(args, 'window');
    const source = wanted ? pickWindow(sources, wanted) : pickScreens(sources, stringArg(args, 'screen') || 'primary')[0];
    if (!source) return { ok: false, text: wanted ? `没找到叫“${wanted}”的窗口（最小化的录不到）。` : '没有找到那块屏幕。' };
    const minutes = Math.min(MAX_MINUTES, Math.max(1, Math.round(numberArg(args, 'minutes') ?? DEFAULT_MINUTES)));
    const sound = booleanArg(args, 'sound') !== false;
    const label = wanted ? `「${source.name ?? wanted}」这个窗口` : stringArg(args, 'screen') === 'secondary' ? '副屏' : '主屏';
    try {
      const result = await startScreenRecording({ label, minutes, sound, sourceId: source.id });
      if (!result.ok) return { ok: false, text: `没录成：${result.error}` };
      return { ok: true, text: `开始录${label}了${sound && !result.withSound ? '（电脑的声音没录上，只有画面）' : ''}，最多 ${minutes} 分钟，到时间会自己停下并存好。告诉用户：说“停止录屏”就停。` };
    } catch (error) {
      return { ok: false, text: `没录成：${error instanceof Error ? error.message : String(error)}` };
    }
  },
  title: '录屏',
};

export const SCREEN_RECORD_CAPABILITIES: PlatformCapability[] = [record];
