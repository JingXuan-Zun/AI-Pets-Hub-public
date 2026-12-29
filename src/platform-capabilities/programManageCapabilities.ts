import { openableByName } from '../agent/appNameBySound';
import { computerControl, TEST_MODE_NOTE, type FoundProgram, type ProgramFolder } from './computerControlTypes';
import { booleanArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability, PlatformCapabilityContext, PlatformCapabilityResult } from './platformCapabilityTypes';

// Programs on this computer (12-25): what starts with Windows, what is installed, removing and
// installing. Removing and installing ask every time, on a card that names what was really found.

// 12-26 (user: "这次卸载只卸载了启动器，游戏本身是没有卸载的"): its folders are looked up before removing it,
// she is told to read the options in the uninstaller, and "gone from the list" is no longer "gone".

const TITLES: Record<string, string> = { clean: '清理卸载后的残留', install: '安装软件', installed: '看装了什么软件', leftovers: '看卸载后还剩什么', search: '找可以安装的软件', startup_list: '看开机自启的软件', startup_set: '改开机自启', uninstall: '卸载软件' };
const DENIED = '用户没有同意，没有动。不要再重复请求，直接告诉用户。';
const programText = (program: FoundProgram) => `${program.name}${program.version ? ` ${program.version}` : ''}${program.publisher ? `（${program.publisher}）` : ''}${program.mb ? ` ${program.mb} MB` : ''}`;

const sizeText = (bytes: number) => (bytes < 1024 ** 2 ? (bytes ? '不到 1 MB' : '空的') : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`);
const WHY: Record<string, string> = { name: '只是同名，未必是它的', settings: '启动器的设置里写着游戏在这里' };
const folderText = (folder: ProgramFolder, withInside = false) => {
  const notes = [folder.data ? '存档 / 设置' : '', !folder.data && folder.why ? WHY[folder.why] ?? '' : '', withInside && folder.inside?.length ? `里面有 ${folder.inside.join('、')}` : ''].filter(Boolean);
  return `${folder.path}　${sizeText(folder.bytes)}${folder.complete === false ? '以上' : ''}${notes.length ? `（${notes.join('；')}）` : ''}`;
};

/** What is still on the disk after removing it, in words she can act on. */
async function leftovers(name: string): Promise<PlatformCapabilityResult> {
  const result = await computerControl({ action: 'leftovers', kind: 'programs', name });
  if (result.error === 'still-installed') return { ok: true, text: `「${name}」还装着，没有卸载过。` };
  if (!result.ok) return { ok: false, text: `没查成：${result.error ?? '未知原因'}` };
  const folders = result.folders ?? [];
  const program = folders.filter((folder) => !folder.data);
  const data = folders.filter((folder) => folder.data);
  const big = program.some((folder) => folder.bytes >= 1024 ** 3);
  return {
    ok: true,
    text: [
      result.listed ? `「${result.used}」还在软件列表里：卸载没有完成，或者刚点完还在进行。` : `「${result.used}」已经不在软件列表里了。`,
      program.length ? `硬盘上还剩：\n${program.map((folder) => folderText(folder, true)).join('\n')}` : '硬盘上没有找到它剩下的程序文件夹。',
      big ? '这么大，多半是游戏本体还在，只卸掉了启动器。不要说卸载干净了：告诉用户还剩多少、在哪里，问要不要清掉（清理用 clean）。' : '',
      data.length ? `另外有存档 / 设置：\n${data.map((folder) => folderText(folder)).join('\n')}\n这些删了就没有进度了，用户没明说就留着。` : '',
      program.some((folder) => folder.why === 'name') && !result.recorded ? '同名的文件夹不一定是它的，先让用户看看里面的东西认一下。' : '',
    ].filter(Boolean).join('\n'),
  };
}

/** Removes what the user pointed at; a card each time, a second one before deleting for good. */
async function clean(context: PlatformCapabilityContext, name: string, paths: string[], permanent: boolean): Promise<PlatformCapabilityResult> {
  if (!context.requestApproval) return { ok: false, text: '清理要先问过用户，请在聊天里说。' };
  if (!paths.length) return { ok: false, text: '需要 folders：要清掉哪些文件夹（完整路径，来自 leftovers，一行一个）。' };
  const seen = await computerControl({ action: 'leftovers', kind: 'programs', name });
  if (!seen.ok || seen.listed) return { ok: false, text: `「${name}」还装着。先卸载，再清理剩下的。` };
  const wanted = paths.map((target) => seen.folders?.find((folder) => folder.path.toLowerCase() === target.replace(/[\\/]+$/u, '').toLowerCase()));
  if (wanted.some((folder) => !folder)) return { ok: false, text: '只能清理 leftovers 查到的文件夹。别的文件夹用 files 的 trash。' };
  const folders = wanted as ProgramFolder[];
  const total = sizeText(folders.reduce((sum, folder) => sum + folder.bytes, 0));
  const ask = (forGood: boolean) => context.requestApproval!({
    detail: [...folders.map((folder) => folderText(folder, true)), forGood ? '直接从硬盘删掉，删了就找不回来了。' : '先放进回收站，还能找回来；清空回收站以后才真正腾出空间。'].join('\n'),
    irreversible: true, title: `${forGood ? '永久删除' : '清理'}「${name}」剩下的 ${total}`,
  });
  if (!await ask(permanent)) return { ok: false, text: DENIED };
  let result = await computerControl({ action: 'clean', kind: 'programs', name, paths: folders.map((folder) => folder.path), permanent });
  if (result.error === 'no-bin' && !permanent) {
    // The Recycle Bin holds only a part of the drive; a game of 40 GB often does not fit.
    if (!await ask(true)) return { ok: false, text: '太大了，回收站放不下，用户也没有同意直接删除，所以没有动。' };
    result = await computerControl({ action: 'clean', kind: 'programs', name, paths: folders.map((folder) => folder.path), permanent: true });
    permanent = result.ok;
  }
  if (result.error === 'in-use') return { ok: false, text: `「${result.used}」里有东西正开着，还不能清。多半是卸载程序的窗口还没关（点“完成”或关掉它），或者启动器还在后台：关掉以后再 clean 一次。` };
  if (!result.ok) return { ok: false, text: `没清成：${result.error ?? '未知原因'}` };
  return { ok: true, text: `${permanent ? `删掉了，腾出 ${total}` : `放进回收站了（${total}），清空回收站以后才真正腾出空间`}。${result.dryRun ? TEST_MODE_NOTE : ''}` };
}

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

async function uninstall(context: PlatformCapabilityContext, name: string, onlyThis: boolean): Promise<PlatformCapabilityResult> {
  if (!context.requestApproval) return { ok: false, text: '卸载要先问过用户，请在聊天里说。' };
  const found = await computerControl({ action: 'find', kind: 'programs', name });
  if (!found.ok) return { ok: false, text: `没查成：${found.error ?? '未知原因'}` };
  if (found.own) return { ok: false, text: '那是我自己，不能由我卸载。要卸载的话请用户自己到系统设置里弄。' };
  const [program, ...others] = found.found ?? [];
  if (!program) return { ok: false, text: `没有装叫「${name}」的软件。可以用 installed 换个名字再查一次。` };
  if (others.length) return { ok: false, text: `对得上的不止一个：${[program, ...others].map(programText).join('；')}。问用户是哪个，再用完整的名字。` };
  const seen = await computerControl({ action: 'look', kind: 'programs', name: program.name });
  if (seen.games?.length && !onlyThis) return { ok: false, text: `「${program.name}」底下还挂着：${seen.games.join('、')}。只卸掉它，这些就打不开，它们占的空间也不会腾出来。先问用户：一起卸（那就先把它们一个个 uninstall，再卸它），还是只卸它（only_this 写 true）。` };
  const folders = seen.ok ? (seen.folders ?? []) : [];
  const detail = [
    programText(program),
    ...(folders.length ? ['占的地方：', ...folders.map((folder) => folderText(folder))] : []),
    '接下来是它自己的卸载程序。它的设置和数据可能会一起删掉，删了要重新安装才能用。卸完我会再看一遍硬盘上还剩什么。',
  ].join('\n');
  if (!await context.requestApproval({ detail, irreversible: true, title: `卸载「${program.name}」` })) return { ok: false, text: DENIED };
  const result = await computerControl({ action: 'uninstall', kind: 'programs', name: program.name });
  if (result.error === 'no-uninstaller') return { ok: false, text: `「${program.name}」没有留下卸载程序，要到系统设置的“已安装的应用”里卸载（settings_page 打开 apps）。` };
  if (!result.ok) return { ok: false, text: `没有卸载成：${result.error ?? '未知原因'}` };
  if (result.dryRun) return { ok: true, text: `卸载「${program.name}」。${TEST_MODE_NOTE}` };
  if (result.gone) return { ok: true, text: `「${program.name}」卸载好了。` };
  return { ok: true, text: [
    `「${program.name}」自己的卸载程序打开了，后面的步骤在它的窗口里（可能先弹出 Windows 的权限确认，那个只能用户自己点）。还没有卸载完，不要说已经卸载了。窗口标题常常不是软件名，用 list_windows 找。`,
    '点“卸载”之前先看清窗口里有哪些选项（清单里看不到勾选框就用 look）：很多游戏默认只卸启动器，“删除游戏资源 / 游戏文件”这类不勾，游戏本体就会留下。用户要卸的是整个软件，这种要勾上；“存档 / 用户数据 / 个人设置”要不要删，用户没说过就先问一句。',
    '卸载完把它的窗口也关掉（点“完成”），再用 leftovers 查硬盘上还剩什么，再告诉用户结果。软件列表里没有了，不等于卸载干净了。',
  ].join('\n') };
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
    { description: 'startup_list 看哪些软件开机自启，startup_set 让某个软件开机自启或不自启（name + on），installed 看装没装某个软件（name），uninstall 卸载（name），leftovers 卸载后看硬盘上还剩什么（name），clean 清掉剩下的（name + folders），search 在微软的软件源里找能装的（name），install 安装（id，来自 search）。', enumValues: Object.keys(TITLES), key: 'action', required: true, type: 'string' },
    { description: '软件名，例如“QQ”。', key: 'name', type: 'string' },
    { description: 'install：search 查到的编号，例如 VideoLAN.VLC。', key: 'id', type: 'string' },
    { description: 'startup_set：true 开机自启，false 不要自启。', key: 'on', type: 'boolean' },
    { description: 'clean：要清掉的文件夹，完整路径，来自 leftovers，一行一个。', key: 'folders', type: 'string' },
    { description: 'clean：true 直接永久删除（用户明确说不要放回收站时才用），默认放进回收站。', key: 'permanent', type: 'boolean' },
    { description: 'uninstall：底下还挂着别的游戏，用户说只卸这一个时写 true。', key: 'only_this', type: 'boolean' },
  ],
  // Asked in run() where it matters, with what was found.
  confirmWhen: () => false,
  describe: (args) => {
    const name = stringArg(args, 'name');
    if (stringArg(args, 'action') === 'startup_set') return `${booleanArg(args, 'on') ? '让' : '不让'}「${name}」开机自启`;
    return `${TITLES[stringArg(args, 'action')] ?? '管理软件'}${name || stringArg(args, 'id') ? `：${name || stringArg(args, 'id')}` : ''}`;
  },
  description: 'Programs on this computer: “哪些软件开机自启”“别让 QQ 开机自启”“有没有装 VLC”“卸载 xx”“xx 卸干净了吗，还有没有残留”“把剩下的也删了”“帮我装一个 VLC”. Uninstalling, cleaning and installing only when the user asks; they are asked on a card. A game often has a launcher and its own files elsewhere: after uninstalling always look with leftovers before saying it is gone. To install: search first, pick the official one (not a plugin or a nightly version), then install with its id. Never download installers from web pages. A stuck program is ended with program end; starting one is launch_app.',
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
    if (action === 'uninstall') return uninstall(context, name, booleanArg(args, 'only_this') === true);
    if (action === 'leftovers') return leftovers(name);
    if (action === 'clean') return clean(context, name, stringArg(args, 'folders').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean), booleanArg(args, 'permanent') === true);
    if (action === 'installed') {
      const result = await computerControl({ action: 'find', kind: 'programs', name });
      if (!result.ok) return { ok: false, text: `没查成：${result.error ?? '未知原因'}` };
      if (result.found?.length) return { ok: true, text: `装了：${result.found.map(programText).join('；')}。` };
      // Asked after an uninstall: off the list is only half of the answer.
      const left = await computerControl({ action: 'leftovers', kind: 'programs', name });
      if (left.ok && left.folders?.length) return leftovers(name);
      // Games of a launcher and unpacked programs are not on that list, and the name may be misheard.
      const openable = await openableByName(name);
      if (openable.length) return { ok: true, text: `软件列表里没有「${name}」，但能打开的有${openable.map((found) => `「${found}」`).join('、')}。要打开就直接用 launch_app，写这个名字。` };
      return { ok: true, text: `没有装叫「${name}」的软件（电脑上一共 ${result.total} 个），硬盘上也没有找到它剩下的文件夹。` };
    }
    const result = await computerControl({ action: 'search', kind: 'programs', name });
    if (result.error === 'no-winget') return { ok: false, text: '这台电脑没有 winget（微软的软件安装工具），装不了。' };
    if (!result.ok) return { ok: false, text: `没查成：${result.error}` };
    return { ok: true, text: result.found?.length ? `能装的：\n${result.found.map((program) => `${program.name}｜${program.id}｜${program.version}`).join('\n')}` : `微软的软件源里没有「${name}」，可以换英文名再查一次。` };
  },
  title: '管理软件 / 开机自启',
};

export const PROGRAM_MANAGE_CAPABILITIES: PlatformCapability[] = [programs];
