import { computerControl, TEST_MODE_NOTE, type ComputerControlResult } from './computerControlTypes';
import { booleanArg, numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability, PlatformCapabilityArgs, PlatformCapabilityResult } from './platformCapabilityTypes';

// The switches of Windows itself (12-25), one tool: they work the same way — on, off, or how it is now.

const SWITCHES: Record<string, string> = { airplane: '飞行模式', bluetooth: '蓝牙', dark_mode: '深色模式', do_not_disturb: '勿扰模式', keep_awake: '不让电脑睡着', night_light: '护眼模式（夜间模式）', wifi: 'Wi-Fi' };
const OTHERS: Record<string, string> = { headphones: '连接蓝牙耳机 / 音箱', input_method: '切换中英文输入', power_plan: '电源模式', settings_page: '打开系统设置页' };
const ALL = { ...SWITCHES, ...OTHERS };
const PAGES = 'home 首页、bluetooth 蓝牙、wifi、network 网络、proxy 代理、vpn、display 显示、nightlight 夜间模式、sound 声音、notifications 通知、focus 勿扰、power 电源、storage 存储、apps 已装软件、startupapps 开机自启、defaultapps 默认应用、update 系统更新、wallpaper 壁纸、colors 颜色、themes 主题、lockscreen 锁屏、taskbar 任务栏、mouse 鼠标、touchpad 触摸板、keyboard 键盘、language 语言、datetime 时间、printers 打印机、microphone / camera 麦克风和摄像头权限、privacy 隐私、gaming 游戏、about 关于';

const what = (args: PlatformCapabilityArgs) => stringArg(args, 'what');
const note = (result: ComputerControlResult) => (result.dryRun ? TEST_MODE_NOTE : '');

async function headphones(args: PlatformCapabilityArgs): Promise<PlatformCapabilityResult> {
  const on = booleanArg(args, 'on');
  const result = await computerControl({ action: 'wireless', device: stringArg(args, 'value'), kind: 'appAudio', ...(on === null ? {} : { on }) });
  const names = (result.devices ?? []).map((device) => `${device.name}${device.connected ? '（已连接）' : ''}`).join('、');
  if (on === null && result.ok) return { ok: true, text: names ? `配对过的蓝牙耳机和音箱：${names}。` : '没有配对过蓝牙耳机或音箱。' };
  if (result.error === 'none-paired') return { ok: false, text: '这台电脑没有配对过蓝牙耳机或音箱。第一次要用户自己在蓝牙设置里配对（settings_page 打开 bluetooth）。' };
  if (result.error === 'several') return { ok: false, text: `对得上的不止一个：${names}。问用户是哪个。` };
  if (result.error === 'no-device') return { ok: false, text: `没有配对过叫这个名字的。配对过的：${names}。` };
  if (result.error === 'no-answer') return { ok: false, text: `「${result.used}」没有${on ? '连上：可能没开机、不在旁边，或正连着手机' : '断开'}。照实告诉用户。` };
  if (!result.ok) return { ok: false, text: `没成功：${result.error ?? '未知原因'}` };
  return { ok: true, text: `「${result.used}」${result.already ? '本来就' : ''}${on ? '连上了' : '断开了'}。${note(result)}${on ? '一般声音会自动换过去；没换就用音量工具的 use_output。' : ''}` };
}

async function powerPlan(args: PlatformCapabilityArgs): Promise<PlatformCapabilityResult> {
  const result = await computerControl({ action: 'power_plan', kind: 'system', value: stringArg(args, 'value') });
  const choices = result.choices?.join('、');
  if (result.error === 'no-plan') return { ok: false, text: `没有对得上的电源模式，现在是「${result.used}」，可以选：${choices}。` };
  if (!result.ok) return { ok: false, text: `没换成：${result.error ?? '未知原因'}` };
  if (choices) return { ok: true, text: `现在是「${result.used}」，可以选：${choices}。` };
  return { ok: true, text: `${result.already ? '本来就是' : '电源模式换成了'}「${result.used}」。${note(result)}` };
}

async function inputMethod(args: PlatformCapabilityArgs): Promise<PlatformCapabilityResult> {
  const language = /en|英/iu.test(stringArg(args, 'value')) ? 'english' : /zh|cn|chinese|中/iu.test(stringArg(args, 'value')) ? 'chinese' : undefined;
  if (!language) return { ok: false, text: 'value 要写 chinese 或 english。' };
  // The window the user types in, not the chat with her.
  const front = await computerControl({ action: 'front', kind: 'window' });
  if (!front.ok) return { ok: false, text: '现在没有打开的窗口可以切输入法。' };
  const result = await computerControl({ action: 'input_method', hwnd: front.hwnd, kind: 'system', value: language });
  return result.ok ? { ok: true, text: `「${front.title}」里的输入法切成${language === 'english' ? '英文' : '中文'}了。${note(result)}` } : { ok: false, text: `没切成：${result.error ?? '未知原因'}` };
}

async function settingsPage(args: PlatformCapabilityArgs): Promise<PlatformCapabilityResult> {
  const result = await computerControl({ action: 'settings_page', kind: 'system', value: stringArg(args, 'value') || 'home' });
  if (result.error === 'no-page') return { ok: false, text: `没有这一页，可以开：${PAGES}。` };
  return result.ok ? { ok: true, text: `系统设置页打开了。${note(result)}` } : { ok: false, text: `没打开：${result.error ?? '未知原因'}` };
}

async function turnSwitch(name: string, args: PlatformCapabilityArgs): Promise<PlatformCapabilityResult> {
  const on = booleanArg(args, 'on');
  const label = SWITCHES[name];
  const result = await computerControl({ action: name === 'keep_awake' ? 'awake' : name, kind: 'system', minutes: numberArg(args, 'minutes') ?? undefined, ...(on === null ? {} : { on }) });
  if (result.error === 'no-device') return { ok: false, text: `这台电脑没有${label}${name === 'wifi' ? '（没有无线网卡，或者网卡被停用了）' : ''}。` };
  if (result.error === 'needs-page') {
    await computerControl({ action: 'settings_page', kind: 'system', value: 'nightlight' });
    return { ok: false, text: '这台电脑从来没开过夜间模式，第一次要在设置页里点。设置页已经打开：用 read_window 看“设置”窗口，点“立即启用”；点过一次以后我就能直接开关了。' };
  }
  if (!result.ok) return { ok: false, text: `没成功：${result.error ?? '未知原因'}` };
  if (on === null) return { ok: true, text: `${label}现在${result.on ? '开着' : '关着'}${result.minutes ? `，还有 ${result.minutes} 分钟` : ''}。` };
  if (name === 'keep_awake') return { ok: true, text: on ? `好了，${result.minutes ? `${result.minutes} 分钟内` : ''}屏幕不会自己变黑，电脑也不会睡着${result.minutes ? '' : '，直到用户说可以了或者桌宠关掉'}。` : '电脑恢复成平时会自己睡着的样子了。' };
  return { ok: true, text: `${label}${result.already ? '本来就' : '已经'}${on ? '开着' : '关掉'}${result.already && !on ? '了' : ''}。${note(result)}${name === 'airplane' && on ? '插着网线的话网还在。' : ''}` };
}

const systemControl: PlatformCapability = {
  args: [
    { description: `要动哪个：${Object.entries(ALL).map(([key, label]) => `${key} ${label}`).join('，')}。`, enumValues: Object.keys(ALL), key: 'what', required: true, type: 'string' },
    { description: 'true 打开 / 连接，false 关掉 / 断开，不写只看现在开没开。', key: 'on', type: 'boolean' },
    { description: `headphones：耳机名字（只有一个就不用写）。power_plan：高性能、平衡、省电、安静，不写就看有哪些。input_method：chinese 或 english。settings_page：${PAGES}。`, key: 'value', type: 'string' },
    { description: 'keep_awake：多少分钟，不写就一直到用户说停。', key: 'minutes', type: 'number' },
  ],
  // Without Wi-Fi the phone, QQ and she herself lose the connection.
  confirmWhen: (args) => (what(args) === 'wifi' && booleanArg(args, 'on') === false) || (what(args) === 'airplane' && booleanArg(args, 'on') === true),
  describe: (args) => {
    const name = what(args);
    const on = booleanArg(args, 'on');
    if (name === 'settings_page') return '打开系统设置页';
    if (name === 'power_plan') return stringArg(args, 'value') ? `电源模式换成「${stringArg(args, 'value')}」` : '看电源模式';
    if (name === 'input_method') return '切换中英文输入';
    if (name === 'headphones') return on === null ? '看配对过的耳机' : `${on ? '连上' : '断开'}蓝牙耳机`;
    return on === null ? `看${SWITCHES[name] ?? '系统开关'}` : `${on ? '打开' : '关掉'}${SWITCHES[name] ?? '系统开关'}${name === 'wifi' && !on ? '（她和手机都会断网）' : ''}`;
  },
  description: 'Switches of Windows itself: “打开蓝牙”“连上我的蓝牙耳机”“关掉 Wi-Fi”“飞行模式”“深色模式”“护眼模式”“开勿扰，别弹通知”“一小时内别让电脑睡着”“换成高性能”“输入法切成英文”“打开蓝牙设置页”. For something of Windows no tool can change, open its settings page and use the desktop tools there. Screens and wallpaper: the screen settings tool. The look of this app itself is settings, not this.',
  group: '电脑',
  id: 'system.control',
  risk: 'change',
  run: async (_context, args) => {
    const name = what(args);
    if (name === 'headphones') return headphones(args);
    if (name === 'power_plan') return powerPlan(args);
    if (name === 'input_method') return inputMethod(args);
    if (name === 'settings_page') return settingsPage(args);
    return SWITCHES[name] ? turnSwitch(name, args) : { ok: false, text: `what 只能是 ${Object.keys(ALL).join('、')}。` };
  },
  title: '系统开关 / 设置页',
};

export const SYSTEM_CONTROL_CAPABILITIES: PlatformCapability[] = [systemControl];
