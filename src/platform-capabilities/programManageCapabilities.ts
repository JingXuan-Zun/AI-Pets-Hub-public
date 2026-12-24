import { computerControl, TEST_MODE_NOTE, type FoundProgram } from './computerControlTypes';
import { booleanArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability, PlatformCapabilityContext, PlatformCapabilityResult } from './platformCapabilityTypes';

// Programs on this computer (12-25): what starts with Windows, what is installed, removing and
// installing. Removing and installing ask every time, on a card that names what was really found.

const TITLES: Record<string, string> = { install: '安装软件', installed: '看装了什么软件', search: '找可以安装的软件', startup_list: '看开机自启的软件', startup_set: '改开机自启', uninstall: '卸载软件' };
const DENIED = '用户没有同意，没有动。不要再重复请求，直接告诉用户。';
const programText = (program: FoundProgram) => `${program.name}${program.version ? ` ${program.version}` : ''}${program.publisher ? `（${program.publisher}）` : ''}${program.mb ? ` ${program.mb} MB` : ''}`;

async function startupSet(name: string, on: boolean): Promise<PlatformCapabilityResult> {
  const result = await computerControl({ action: 'startup_set', kind: 'programs', name, on });
  if (result.error === 'not-found') return { ok: false, text: `开机自启里没有「${name}」。先用 startup_list 看看名字。` };
  if (result.error === 'several') return { ok: false, text: `对得上的不止一个：${result.startup?.map((item) => item.name).join('、')}。问用户是哪个。` };
  if (result.error === 'needed') return { ok: false, text: `「${result.used}」是 Windows 自己要用的（输入法或安全防护），不能关。告诉用户。` };
  if (result.error === 'admin') {
    await computerControl({ action: 'settings_page', kind: 'system', value: 'startupapps' });
    return { ok: false, text: `「${result.used}」是给所有用户设的自启，要管理员才能改，我直接改不了。设置里的“启动”页已经打开：用 read_window 找到它，点它右边的开关。` };
  }
  if (!result.ok) return { ok: false, text: `没改成：${result.error ?? '未知原因'}` };
  return { ok: true, text: `「${result.used}」${result.already ? '本来就' : '以后'}${on ? '会' : '不会'}跟着开机启动${result.already ? '' : '了'}。${result.dryRun ? TEST_MODE_NOTE : ''}${on ? '' : '现在开着的不受影响。'}` };
}

async function uninstall(context: PlatformCapabilityContext, name: string): Promise<PlatformCapabilityResult> {
  if (!context.requestApproval) return { ok: false, text: '卸载要先问过用户，请在聊天里说。' };
  const found = await computerControl({ action: 'find', kind: 'programs', name });
  if (!found.ok) return { ok: false, text: `没查成：${found.error ?? '未知原因'}` };
  if (found.own) return { ok: false, text: '那是我自己，不能由我卸载。要卸载的话请用户自己到系统设置里弄。' };
  const [program, ...others] = found.found ?? [];
  if (!program) return { ok: false, text: `没有装叫「${name}」的软件。可以用 installed 换个名字再查一次。` };
  if (others.length) return { ok: false, text: `对得上的不止一个：${[program, ...others].map(programText).join('；')}。问用户是哪个，再用完整的名字。` };
  if (!await context.requestApproval({ detail: `${programText(program)}\n它的设置和数据可能会一起删掉，删了要重新安装才能用。`, irreversible: true, title: `卸载「${program.name}」` })) return { ok: false, text: DENIED };
  const result = await computerControl({ action: 'uninstall', kind: 'programs', name: program.name });
  if (result.error === 'no-uninstaller') return { ok: false, text: `「${program.name}」没有留下卸载程序，要到系统设置的“已安装的应用”里卸载（settings_page 打开 apps）。` };
  if (!result.ok) return { ok: false, text: `没有卸载成：${result.error ?? '未知原因'}` };
  if (result.dryRun) return { ok: true, text: `卸载「${program.name}」。${TEST_MODE_NOTE}` };
  return { ok: true, text: result.gone ? `「${program.name}」卸载好了。` : `「${program.name}」自己的卸载程序打开了，后面的步骤在它的窗口里（可能先弹出 Windows 的权限确认，那个只能用户自己点）。还没有卸载完，不要说已经卸载了；用户要你继续点的话，用 read_window 看那个窗口。` };
}

async function install(context: PlatformCapabilityContext, id: string): Promise<PlatformCapabilityResult> {
  if (!context.requestApproval) return { ok: false, text: '安装要先问过用户，请在聊天里说。' };
  if (!id.includes('.')) return { ok: false, text: 'id 要用 search 查到的那个，例如 VideoLAN.VLC。先 search。' };
  // Looked up again, so the card shows what the list says and not what she remembers.
  const listed = await computerControl({ action: 'search', kind: 'programs', name: id });
  const program = listed.found?.find((entry) => entry.id?.toLowerCase() === id.toLowerCase());
  if (!program?.id) return { ok: false, text: listed.error === 'no-winget' ? '这台电脑没有 winget（微软的软件安装工具），装不了。' : `没有查到 ${id}。先用 search 找。` };
  const approved = await context.requestApproval({
    detail: `${program.name} ${program.version ?? ''}\n编号：${program.id}\n从微软的软件源 winget 下载它的官方安装包并安装。同意就等于接受这个软件的使用许可；装的时候 Windows 可能还会弹出权限确认，那个只能你自己点。`,
    irreversible: true, title: `下载并安装「${program.name}」`,
  });
  if (!approved) return { ok: false, text: DENIED };
  const run = async () => {
    const result = await computerControl({ action: 'install', id: program.id, kind: 'programs' });
    return result.ok ? { ok: true, text: `「${program.name}」装好了，可以用 launch_app 打开。${result.dryRun ? TEST_MODE_NOTE : ''}` } : { ok: false, text: `「${program.name}」没装上：${result.error ?? '未知原因'}` };
  };
  return context.runInBackground ? context.runInBackground({ expect: '1～5 分钟', kind: 'program-install', run, title: `安装：${program.name}` }) : run();
}

const programs: PlatformCapability = {
  args: [
    { description: 'startup_list 看哪些软件开机自启，startup_set 让某个软件开机自启或不自启（name + on），installed 看装没装某个软件（name），uninstall 卸载（name），search 在微软的软件源里找能装的（name），install 安装（id，来自 search）。', enumValues: Object.keys(TITLES), key: 'action', required: true, type: 'string' },
    { description: '软件名，例如“QQ”。', key: 'name', type: 'string' },
    { description: 'install：search 查到的编号，例如 VideoLAN.VLC。', key: 'id', type: 'string' },
    { description: 'startup_set：true 开机自启，false 不要自启。', key: 'on', type: 'boolean' },
  ],
  // Asked in run() where it matters, with what was found.
  confirmWhen: () => false,
  describe: (args) => {
    const name = stringArg(args, 'name');
    if (stringArg(args, 'action') === 'startup_set') return `${booleanArg(args, 'on') ? '让' : '不让'}「${name}」开机自启`;
    return `${TITLES[stringArg(args, 'action')] ?? '管理软件'}${name || stringArg(args, 'id') ? `：${name || stringArg(args, 'id')}` : ''}`;
  },
  description: 'Programs on this computer: “哪些软件开机自启”“别让 QQ 开机自启”“有没有装 VLC”“卸载 xx”“帮我装一个 VLC”. Uninstalling and installing only when the user asks; they are asked on a card. To install: search first, pick the official one (not a plugin or a nightly version), then install with its id. Never download installers from web pages. A stuck program is ended with program end; starting one is launch_app.',
  group: '电脑',
  id: 'programs.manage',
  risk: 'change',
  run: async (context, args) => {
    const action = stringArg(args, 'action');
    const name = stringArg(args, 'name').trim();
    if (action === 'install') return install(context, stringArg(args, 'id').trim());
    if (action === 'startup_list') {
      const result = await computerControl({ action, kind: 'programs' });
      if (!result.ok) return { ok: false, text: `没读到：${result.error ?? '未知原因'}` };
      const names = (on: boolean) => (result.startup ?? []).filter((item) => item.on === on).map((item) => item.name).join('、') || '没有';
      return { ok: true, text: `会跟着开机启动的：${names(true)}。\n已经关掉的：${names(false)}。` };
    }
    if (!TITLES[action]) return { ok: false, text: `action 只能是 ${Object.keys(TITLES).join('、')}。` };
    if (!name) return { ok: false, text: '需要 name（软件名）。' };
    if (action === 'startup_set') {
      const on = booleanArg(args, 'on');
      return on === null ? { ok: false, text: '需要 on：true 自启，false 不自启。' } : startupSet(name, on);
    }
    if (action === 'uninstall') return uninstall(context, name);
    if (action === 'installed') {
      const result = await computerControl({ action: 'find', kind: 'programs', name });
      if (!result.ok) return { ok: false, text: `没查成：${result.error ?? '未知原因'}` };
      return { ok: true, text: result.found?.length ? `装了：${result.found.map(programText).join('；')}。` : `没有装叫「${name}」的软件（电脑上一共 ${result.total} 个）。` };
    }
    const result = await computerControl({ action: 'search', kind: 'programs', name });
    if (result.error === 'no-winget') return { ok: false, text: '这台电脑没有 winget（微软的软件安装工具），装不了。' };
    if (!result.ok) return { ok: false, text: `没查成：${result.error}` };
    return { ok: true, text: result.found?.length ? `能装的：\n${result.found.map((program) => `${program.name}｜${program.id}｜${program.version}`).join('\n')}` : `微软的软件源里没有「${name}」，可以换英文名再查一次。` };
  },
  title: '管理软件 / 开机自启',
};

export const PROGRAM_MANAGE_CAPABILITIES: PlatformCapability[] = [programs];
