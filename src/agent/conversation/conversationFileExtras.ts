import { desktopPetShellRuntime } from '../../desktopShellRuntime';
import { computerControl, TEST_MODE_NOTE, type ComputerFileEntry } from '../../platform-capabilities/computerControlTypes';
import type { ConversationToolRuntime } from './conversationToolContract';

// The later half of the files tool (12-25): newest files, sizes, words inside files, archives, the
// Recycle Bin, printing, Word / Excel / PowerPoint, and several files on one card.

export const DOCUMENT = /\.(?:docx|pdf|pptx|xlsx|xlsm)$/iu;
export const WRITABLE_DOCUMENT = /\.(?:docx|xlsx)$/iu;
/** The same as in electron/computerControl/fileControlService.cjs. */
export const READ_CHARS = 60_000;
const DENIED = '用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。';

export const EXTRA_FILE_ACTIONS: Record<string, string> = {
  bin_empty: '清空回收站', bin_list: '查看回收站', bin_restore: '从回收站找回文件', print: '打印文件', recent: '查看最近的文件',
  rename_many: '批量改名', search_content: '按内容找文件', size: '看占多大地方', unzip: '解压', zip: '压缩',
};
export const CHANGING_EXTRA_ACTIONS = ['bin_empty', 'bin_restore', 'print', 'rename_many', 'unzip', 'zip'];

export function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)}KB`;
  return bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)}MB` : `${(bytes / 1024 ** 3).toFixed(2)}GB`;
}

export function timeText(at: number | undefined) {
  if (!at) return '';
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}-`}${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

const line = (entry: ComputerFileEntry) => `${entry.kind === 'directory' ? '📁' : '📄'} ${entry.path} ${sizeText(entry.sizeBytes ?? entry.bytes ?? 0)}${entry.partial ? '（没数完）' : ''}${entry.modifiedAt ? ` ${timeText(entry.modifiedAt)}` : ''}`;
const str = (args: Record<string, unknown>, key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');

/** `paths` as a list, or as text with one path per line; `path` when there is only one. */
export function pathList(args: Record<string, unknown>, key = 'paths') {
  const value = args[key];
  const list = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n/u) : []).map((item) => String(item).trim()).filter(Boolean);
  return list.length || key !== 'paths' ? list : [str(args, 'path')].filter(Boolean);
}

/** "D:\下载\*.png": the files it stands for. */
export async function expandWildcards(paths: string[]): Promise<string[] | string> {
  const found: string[] = [];
  for (const path of paths) {
    const at = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    const pattern = path.slice(at + 1);
    if (!/[*?]/u.test(pattern)) { found.push(path); continue; }
    const folder = path.slice(0, at);
    const result = await desktopPetShellRuntime.listDirectory({ limit: 300, path: /^[a-z]:$/iu.test(folder) ? `${folder}\\` : folder }) as { entries?: { kind?: string; name?: string; path?: string }[]; error?: string; ok?: boolean } | null;
    if (!result?.ok) return `失败：${result?.error ?? `读不了 ${folder}`}`;
    const wanted = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '.*').replace(/\?/gu, '.')}$`, 'iu');
    const matches = (result.entries ?? []).filter((entry) => entry.kind === 'file' && wanted.test(entry.name ?? '')).map((entry) => entry.path ?? '');
    if (!matches.length) return `失败：${folder} 里没有符合 ${pattern} 的文件。`;
    found.push(...matches);
  }
  return [...new Set(found)];
}

const nameOf = (path: string) => path.split(/[\\/]/u).pop() ?? path;
const shortList = (paths: string[]) => `${paths.slice(0, 8).map(nameOf).join('、')}${paths.length > 8 ? ` 等 ${paths.length} 个` : ''}`;

type FileChange = { action: string; destinationDirectory?: string; newName?: string; sourcePath: string };
type ChangeResult = { destinationPath?: string; error?: string; ok?: boolean; sourceExists?: boolean; willOverwrite?: boolean } | null;
const change = (request: FileChange, dryRun = false) => desktopPetShellRuntime.executeFileManagementAction({ ...request, ...(dryRun ? { dryRun: true } : {}) }) as Promise<ChangeResult>;

/** Several files, one card: tried first without changing anything, so the card says what will happen. */
export async function changeMany(runtime: Pick<ConversationToolRuntime, 'requestApproval'>, label: string, changes: FileChange[], options: { irreversible?: boolean; to?: string } = {}): Promise<string> {
  if (changes.length > 300) return '失败：一次最多 300 个。';
  let overwrites = 0;
  for (const request of changes) {
    const preview = await change(request, true);
    if (!preview?.ok) return `失败：${nameOf(request.sourcePath)}：${preview?.error ?? '无法执行'}。一个都没动。`;
    if (preview.sourceExists === false) return `失败：找不到 ${request.sourcePath}。一个都没动。`;
    if (preview.willOverwrite) overwrites += 1;
  }
  const title = `${label} ${changes.length} 个文件${options.to ? ` → ${options.to}` : ''}`;
  const lines = changes.slice(0, 30).map((request) => (request.newName ? `${nameOf(request.sourcePath)} → ${request.newName}` : request.sourcePath));
  const approved = await runtime.requestApproval({
    detail: [title, ...lines, changes.length > lines.length ? `……还有 ${changes.length - lines.length} 个` : '', overwrites ? `注意：有 ${overwrites} 个同名文件会被覆盖。` : ''].filter(Boolean).join('\n'),
    irreversible: Boolean(options.irreversible || overwrites),
    title,
  });
  if (!approved) return DENIED;
  const failed: string[] = [];
  for (const request of changes) {
    const result = await change(request);
    if (!result?.ok) failed.push(`${nameOf(request.sourcePath)}（${result?.error ?? '执行失败'}）`);
  }
  return `已${label} ${changes.length - failed.length} 个：${shortList(changes.map((request) => request.sourcePath))}${options.to ? ` → ${options.to}` : ''}。${failed.length ? `这几个没成：${failed.slice(0, 8).join('、')}` : ''}`;
}

async function renameMany(runtime: Pick<ConversationToolRuntime, 'requestApproval'>, args: Record<string, unknown>) {
  const paths = await expandWildcards(pathList(args));
  if (typeof paths === 'string') return paths;
  const names = pathList(args, 'new_names');
  if (!paths.length || paths.length !== names.length) return `rename_many 需要一样多的 paths 和 new_names（现在 ${paths.length} 个文件、${names.length} 个新名字）。`;
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) return '失败：新名字里有重复的。';
  return changeMany(runtime, '改名', paths.map((sourcePath, index) => ({ action: 'rename_path', newName: names[index], sourcePath })));
}

async function binEmpty(runtime: Pick<ConversationToolRuntime, 'requestApproval'>) {
  const bin = await computerControl({ action: 'bin_list', kind: 'files' });
  if (!bin.ok) return `失败：${bin.error ?? '读不到回收站'}`;
  if (!bin.total) return '回收站本来就是空的。';
  const items = bin.items ?? [];
  const title = `清空回收站：${bin.total} 个，共 ${sizeText(bin.bytes ?? 0)}，清掉就找不回来了`;
  if (!await runtime.requestApproval({ detail: [title, ...items.slice(0, 15).map((item) => `${item.name}（原来在 ${item.from}）`), bin.total > 15 ? `……还有 ${bin.total - 15} 个` : ''].filter(Boolean).join('\n'), irreversible: true, title })) return DENIED;
  const result = await computerControl({ action: 'bin_empty', kind: 'files' });
  return result.ok ? `回收站清空了，腾出 ${sizeText(bin.bytes ?? 0)}。${result.dryRun ? TEST_MODE_NOTE : ''}` : `失败：${result.error}`;
}

async function printFile(runtime: Pick<ConversationToolRuntime, 'requestApproval'>, path: string) {
  const info = await computerControl({ action: 'print_info', kind: 'files', path });
  if (!info.ok) return `失败：${info.error}`;
  if (!info.printer) return '失败：这台电脑没有设默认打印机。';
  if (!info.can) return `失败：打开这种文件的程序不支持直接打印。可以用 open_file 打开它，再按 Ctrl+P，由用户确认。`;
  const toFile = /pdf|xps|onenote|fax/iu.test(info.printer);
  const title = `打印 ${nameOf(path)}，用「${info.printer}」`;
  if (!await runtime.requestApproval({ detail: `${title}\n${toFile ? '这是存成文件的虚拟打印机，会弹出保存窗口，不会真的出纸。' : '发出去就开始出纸了。'}${info.offline ? '\n注意：打印机现在显示离线。' : ''}`, irreversible: true, title })) return DENIED;
  const result = await computerControl({ action: 'print', kind: 'files', path });
  return result.ok ? `已发给打印机「${info.printer}」${toFile ? '，等用户在弹出的窗口里选存到哪里' : ''}。${result.dryRun ? TEST_MODE_NOTE : ''}有没有真的打出来我看不到，照实说。` : `失败：${result.error}`;
}

/** Files and folders by name: in one place, or on every drive when no place is said. */
export async function searchByName(path: string, query: string): Promise<string> {
  if (!query) return 'search 需要 query。';
  const result = await computerControl({ action: 'search_name', kind: 'files', ...(path ? { path } : {}), query });
  if (!result.ok) return `失败：${result.error ?? '搜索失败'}`;
  const where = path || '所有的盘';
  const unfinished = result.complete ? '' : '没有全找完，可以换个更小的文件夹再找。';
  if (!result.matches?.length) return `${where} 里没有名字包含“${query}”的文件或文件夹。${unfinished || '已经全找过了，不用换个盘再找；可以换个叫法（中文名、英文名）试一次。'}`;
  return [`找到 ${result.total} 个${(result.total ?? 0) > result.matches.length ? `，列出前 ${result.matches.length} 个` : ''}（${where}，文件夹也算）：`, ...result.matches.map((entry) => (entry.kind === 'directory' ? `📁 ${entry.path} ${timeText(entry.modifiedAt)}` : line(entry))), unfinished].filter(Boolean).join('\n');
}

/** One of the extra actions; null when it is not one of them. */
export async function runExtraFileAction(runtime: Pick<ConversationToolRuntime, 'requestApproval'>, action: string, args: Record<string, unknown>): Promise<string | null> {
  if (!Object.hasOwn(EXTRA_FILE_ACTIONS, action)) return null;
  const path = str(args, 'path');
  if (action === 'bin_empty') return binEmpty(runtime);
  if (action === 'bin_list') {
    const bin = await computerControl({ action, kind: 'files' });
    if (!bin.ok) return `失败：${bin.error ?? '读不到回收站'}`;
    return bin.total ? [`回收站里有 ${bin.total} 个，共 ${sizeText(bin.bytes ?? 0)}，最近删的在前面：`, ...(bin.items ?? []).map((item) => `${item.name} ${sizeText(item.size)} ${timeText(item.at)} 原来在 ${item.from}`)].join('\n') : '回收站是空的。';
  }
  if (action === 'bin_restore') {
    const result = await computerControl({ action, kind: 'files', query: str(args, 'query') });
    if (result.ok) return `找回来了：${result.path}。${result.dryRun ? TEST_MODE_NOTE : ''}`;
    if (result.error === 'not-found') return '失败：回收站里没有这个文件。';
    if (result.error === 'taken') return `失败：原来的位置已经有同名文件了（${result.path}），没有还原，免得覆盖。`;
    if (result.error === 'several') return `对得上的不止一个：${(result.items ?? []).map((item) => `${item.from}\\${item.name}`).join('；')}。问用户是哪个，再用完整路径还原。`;
    return `失败：${result.error}`;
  }
  if (action === 'rename_many') return renameMany(runtime, args);
  if (action === 'zip') {
    const paths = await expandWildcards(pathList(args));
    if (typeof paths === 'string') return paths;
    const plan = await computerControl({ action: 'zip_plan', kind: 'files', paths, to: str(args, 'to') });
    if (!plan.ok) return `失败：${plan.error}`;
    const title = `压缩 ${paths.length === 1 ? nameOf(paths[0]) : `${paths.length} 个文件`} → ${plan.path}`;
    if (!await runtime.requestApproval({ detail: [title, ...paths.slice(0, 20)].join('\n'), irreversible: false, title })) return DENIED;
    const result = await computerControl({ action, kind: 'files', paths, to: str(args, 'to') });
    return result.ok ? `压缩好了：${result.path}（${sizeText(result.sizeBytes ?? 0)}）。原来的文件都还在。` : `失败：${result.error}`;
  }
  if (!path) return '需要 path（完整路径）；不知道路径时先用 places。';
  if (action === 'print') return printFile(runtime, path);
  if (action === 'unzip') {
    const plan = await computerControl({ action: 'unzip_plan', kind: 'files', path, to: str(args, 'to') });
    if (!plan.ok) return `失败：${plan.error}`;
    const title = `解压 ${nameOf(path)} → ${plan.path}`;
    if (!await runtime.requestApproval({ detail: title, irreversible: false, title })) return DENIED;
    const result = await computerControl({ action, kind: 'files', path, to: str(args, 'to') });
    return result.ok ? `解压好了：${result.path}，里面有 ${result.count} 项：${(result.entryNames ?? []).join('、')}` : `失败：${result.error}`;
  }
  if (action === 'recent') {
    const result = await computerControl({ action, days: Number(args.days) || 0, kind: 'files', path });
    if (!result.ok) return `失败：${result.error}`;
    return result.entries?.length ? [`${path} 里${Number(args.days) > 0 ? `最近 ${args.days} 天` : ''}有 ${result.total} 个文件，最新的在前面：`, ...result.entries.map(line)].join('\n') : `${path} 里没有${Number(args.days) > 0 ? `最近 ${args.days} 天的` : ''}文件。不要挨个文件夹、挨个盘去翻：问用户存在哪里了。`;
  }
  if (action === 'size') {
    const result = await computerControl({ action, kind: 'files', path });
    if (!result.ok) return `失败：${result.error}`;
    return [`${path} 共 ${sizeText(result.bytes ?? 0)}，${result.files} 个文件${result.complete ? '' : '（太多了，没数完，实际更大）'}。`, ...(result.entries?.length ? ['里面最占地方的：', ...result.entries.map(line)] : [])].join('\n');
  }
  const query = str(args, 'query');
  if (!query) return 'search_content 需要 query（要找的字）。';
  const result = await computerControl({ action: 'search_content', kind: 'files', path, query });
  if (!result.ok) return `失败：${result.error}`;
  const scope = `看了 ${result.looked} 个能读的文件（文本、Word、Excel、PPT、PDF）${result.complete ? '' : '，没有全看完，可以换个更小的文件夹'}`;
  return result.matches?.length ? [`找到 ${result.matches.length} 个写了“${query}”的，${scope}：`, ...result.matches.map((entry) => `${line(entry)}\n   …${entry.snippet}…`)].join('\n') : `${path} 里没有写了“${query}”的文件，${scope}。`;
}

/** Word, Excel, PowerPoint: the words in them, a part at a time. */
export async function readDocumentText(path: string, offset: number): Promise<string> {
  const result = await computerControl({ action: 'read_document', kind: 'files', offset, path });
  if (!result.ok) return `失败：${result.error ?? '读不了这个文件'}`;
  if (!result.text) return '（没有读到文字，可能全是图片）';
  return `${result.text}${(result.to ?? 0) < (result.length ?? 0) ? `\n（全文 ${result.length} 字，读到第 ${result.to} 字；接着读就写 offset=${result.to}）` : ''}`;
}

export const sliceText = (text: string, offset: number) => (text.length > offset + READ_CHARS || offset > 0
  ? `${text.slice(offset, offset + READ_CHARS)}${text.length > offset + READ_CHARS ? `\n（后面还有；接着读就写 offset=${offset + READ_CHARS}）` : ''}`
  : text);
