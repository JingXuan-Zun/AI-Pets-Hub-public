import { desktopPetShellRuntime } from '../../desktopShellRuntime';
import { computerControl } from '../../platform-capabilities/computerControlTypes';
import { editFileText } from './conversationFileEdit';
import { changeMany, CHANGING_EXTRA_ACTIONS, DOCUMENT, EXTRA_FILE_ACTIONS, expandWildcards, pathList, readDocumentText, runExtraFileAction, searchByName, sizeText, sliceText, timeText, WRITABLE_DOCUMENT } from './conversationFileExtras';
import type { ConversationTool } from './conversationToolContract';

// File operations through the local file service instead of clicking through Explorer:
// renaming in Explorer by mouse took 28 rounds in a live run, the service does it in one.
// Reading runs directly; every change asks the user, with a dry run first so the card can
// say whether the source exists and whether something would be overwritten.
// `places` gives the starting points (user folders, drives, the app's own folders) so the
// character looks things up itself instead of answering “I don't know where that is”.

type FileEntry = { kind?: string; modifiedAt?: number; name?: string; path?: string; sizeBytes?: number };
type FileResult = {
  destinationPath?: string;
  entries?: FileEntry[];
  error?: string;
  matches?: FileEntry[];
  ok?: boolean;
  sourceExists?: boolean;
  sourcePath?: string;
  text?: string;
  content?: string;
  totalEntryCount?: number;
  truncated?: boolean;
  willOverwrite?: boolean;
};

const CHANGE_ACTIONS: Record<string, { label: string; service: string }> = {
  copy: { label: '复制', service: 'copy_path' },
  create_folder: { label: '新建文件夹', service: 'create_directory' },
  move: { label: '移动', service: 'move_path' },
  rename: { label: '重命名', service: 'rename_path' },
  trash: { label: '移到回收站', service: 'trash_path' },
  write: { label: '写入文件', service: 'write_text_file' },
};
const LIST_LIMIT = 80;
const READ_MAX_BYTES = 512 * 1024;

function str(args: Record<string, unknown>, key: string) {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : '';
}

function formatEntry(entry: FileEntry) {
  const kind = entry.kind === 'directory' ? '📁' : '📄';
  const size = entry.kind === 'directory' || typeof entry.sizeBytes !== 'number' ? '' : ` ${sizeText(entry.sizeBytes)}`;
  return `${kind} ${entry.path ?? entry.name ?? ''}${size}${entry.modifiedAt ? ` ${timeText(entry.modifiedAt)}` : ''}`;
}

async function call<T>(promise: Promise<unknown> | undefined): Promise<T> {
  return (await promise ?? {}) as T;
}

// Actions that change files (or open one in a program); the task then ends with verify_goal.
const CHANGING_FILE_ACTIONS = new Set(['write', 'edit', 'rename', 'move', 'copy', 'create_folder', 'trash', 'open_file', ...CHANGING_EXTRA_ACTIONS]);

/** A real Word or Excel file instead of text with that ending (which Word refuses to open). */
async function writeDocument(runtime: { requestApproval: (request: { detail: string; irreversible?: boolean; title: string }) => Promise<boolean> }, path: string, args: Record<string, unknown>) {
  const content = typeof args.text === 'string' ? args.text : '';
  if (!content.trim()) return 'write 需要 text（要写的内容）。';
  if (str(args, 'mode') === 'append') return '失败：Word 和 Excel 不能追加。要加几句，就用 edit：find 写最后一段里的几个字，text 写同样的字加上新内容。';
  const overwrite = str(args, 'mode') === 'overwrite';
  const title = `${overwrite ? '覆盖' : '新建'}${/\.docx$/iu.test(path) ? ' Word 文档' : ' Excel 表格'}：${path}`;
  const detail = [title, overwrite ? '注意：原来的内容和排版都会被换掉。' : '', `内容：${content.length > 200 ? `${content.slice(0, 200)}…` : content}`].filter(Boolean).join('\n');
  if (!await runtime.requestApproval({ detail, irreversible: overwrite, title })) return '用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。';
  const result = await computerControl({ action: 'write_document', kind: 'files', overwrite, path, text: content });
  return result.ok ? `已写好：${result.path ?? path}` : `失败：${result.error ?? '没有写成'}`;
}

export const conversationFileTool: ConversationTool = {
  changesState: (args) => CHANGING_FILE_ACTIONS.has(str(args, 'action')),
  confirmation: () => null,
  definition: {
    function: {
      description: [
        '直接操作电脑上的文件和文件夹（比在资源管理器里点鼠标快且准）：',
        'places 列出常用位置（桌面、下载、文档、各个盘、桌宠程序文件夹、语音包和语音识别模型的文件夹），不需要 path；',
        'open 在资源管理器里打开文件夹（文件则打开所在文件夹并选中它），只在用户想看里面的内容或位置时用；open_file 用默认程序打开一个文件（app 写程序名就用那个程序打开：记事本、WPS、VS Code、Photoshop……电脑上装了的都行），要打开文档、表格、图片时用它，不要用 run_command；把桌面上的东西挪到别的屏幕要用 move_desktop_icon，不要用 open；',
        'list 列出文件夹内容；search 按名字找文件和文件夹（path 写在哪个文件夹里找；不写就把所有的盘一次找完，约十几秒，不要一个盘一个盘地搜；可以用 *.mp4 这样的通配符）；recent 列出文件夹里最新的文件（“刚下载的那个”就看下载文件夹，那里没有就问用户存在哪，不要挨个盘翻；days 只看最近几天）；search_content 找里面写了某些字的文件（文本、Word、Excel、PPT、PDF）；size 看占多大、里面什么最占地方（“C 盘什么最占地方”就用 C:\\）；',
        'read 读文件里的文字：文本、Word（docx）、Excel（xlsx）、PPT（pptx）、PDF 都能读，六万字以内一次读完，更长的才分段（offset）；',
        'rename 重命名（new_name 只写新名字）；move / copy 到 to 文件夹；create_folder 新建文件夹（path 是新文件夹的完整路径）；trash 移到回收站；move / copy / trash 一次处理很多文件就写 paths（可以用通配符，例如 D:\\下载\\*.png），只问用户一次，不要一个一个来；rename_many 批量改名（paths 和 new_names 一一对应）；',
        'zip 压缩（path 或 paths，to 可选）；unzip 解压（zip、7z、rar、tar，会解到一个新文件夹）；bin_list 看回收站、bin_restore 找回删掉的文件（query 写名字，不写就是最近删的那个）、bin_empty 清空回收站；print 打印；',
        'write 写文本文件（path 是文件完整路径，text 是内容；mode 默认 create 只新建，已有文件时用 append 追加到末尾，或 overwrite 覆盖）。新建、写文本文件用 write，不要用 run_command。path 以 .docx 或 .xlsx 结尾就会写成真正的 Word / Excel：Word 里 # 是标题、- 是要点、|a|b| 是表格；Excel 一行是一行，格子之间用 Tab 分开。',
        'edit 只改文件里的一小段（文本、Word、Excel、PPT 都行，别的内容和排版不动）：path 加 edits，每处写 find（文件里的原文，先 read 过再照抄，要能和别处区分开）和 text（改成什么，写空就是删掉）；同样的字全都要改就加 all: true；几处一起写，只问用户一次。改几个字、一句话、一格数字都用 edit，不要用 write 把整个文件重写一遍；',
        '路径用完整的绝对路径。不知道路径时：先 places，再用 search / list 在相关位置里找；资源管理器窗口的地址栏也能用 read_window 读到。',
        '查看类操作（places、list、search、read、open、open_file）直接做；会改动文件的操作每次都会请用户确认。',
      ].join(''),
      name: 'files',
      parameters: {
        properties: {
          action: { enum: ['places', 'list', 'search', 'read', 'open', 'open_file', 'rename', 'move', 'copy', 'create_folder', 'trash', 'write', 'edit', ...Object.keys(EXTRA_FILE_ACTIONS)], type: 'string' },
          app: { description: 'open_file 用什么程序打开（可选）：不写用默认程序；写程序名（中文或英文都行，例如 记事本、WPS、VS Code）', type: 'string' },
          mode: { description: 'write 的方式：create 新建（默认，已有同名文件会失败）、append 追加、overwrite 覆盖', enum: ['create', 'append', 'overwrite'], type: 'string' },
          edits: { description: 'edit 要改的地方', items: { properties: { all: { description: '这段原文出现几次就改几次（默认只能有一处）', type: 'boolean' }, find: { description: '文件里现在的原文，照抄', type: 'string' }, text: { description: '改成什么', type: 'string' } }, required: ['find', 'text'], type: 'object' }, type: 'array' },
          days: { description: 'recent：只看最近几天的（可选）', type: 'number' },
          new_names: { description: 'rename_many 的新名字（含扩展名），和 paths 一一对应', items: { type: 'string' }, type: 'array' },
          offset: { description: 'read：从第几个字开始读（接着上次读到的地方）', type: 'number' },
          paths: { description: '一次处理多个文件时写在这里（完整路径，可以有通配符）', items: { type: 'string' }, type: 'array' },
          new_name: { description: 'rename 的新名字（含扩展名），例如 “报告.docx”', type: 'string' },
          path: { description: '文件或文件夹的完整路径；search 时是在哪个文件夹里找；places 不需要', type: 'string' },
          query: { description: 'search 的关键词（文件名的一部分）；search_content 要找的字；bin_restore 要找回的文件名', type: 'string' },
          text: { description: 'write 要写进去的文字', type: 'string' },
          to: { description: 'move / copy 的目标文件夹完整路径', type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  sequential: true,
  run: async (runtime, args) => {
    const action = str(args, 'action');
    const path = str(args, 'path');
    const knownFolders = typeof window === 'undefined' ? null : window.desktopPetShell?.knownFolders ?? null;
    if (action === 'places') {
      const result = await knownFolders?.list();
      if (!result?.ok) return `失败：${result?.error ?? '读不到常用位置'}`;
      return [
        ...(result.folders ?? []).map((folder) => `📁 ${folder.label}：${folder.path}`),
        `💽 盘：${(result.drives ?? []).join('  ')}`,
      ].join('\n');
    }
    if (action === 'search') return searchByName(path, str(args, 'query'));
    const extra = await runExtraFileAction(runtime, action, args);
    if (extra !== null) return extra;
    if (['copy', 'move', 'trash'].includes(action) && (pathList(args).length > 1 || /[*?]/u.test(pathList(args)[0] ?? ''))) {
      const paths = await expandWildcards(pathList(args));
      if (typeof paths === 'string') return paths;
      const folder = str(args, 'to');
      if (action !== 'trash' && !folder) return `${action} 需要 to（目标文件夹）。`;
      return changeMany(runtime, CHANGE_ACTIONS[action].label, paths.map((sourcePath) => ({ action: CHANGE_ACTIONS[action].service, ...(folder ? { destinationDirectory: folder } : {}), sourcePath })), { irreversible: action === 'trash', to: folder });
    }
    if (!path) return '需要 path（完整路径）；不知道路径时先用 places。';
    if (action === 'open') {
      const result = await knownFolders?.reveal(path);
      if (!result?.ok) return `失败：${result?.error ?? '打不开'}`;
      return result.kind === 'file' ? `已打开所在文件夹并选中：${result.path ?? path}` : `已在资源管理器里打开：${result.path ?? path}`;
    }
    if (action === 'open_file') {
      if (!knownFolders?.openFile) return '失败：现在不能打开文件。';
      const result = await knownFolders.openFile(path, str(args, 'app') || undefined);
      if (!result?.ok) return `失败：${result?.error ?? '打不开'}`;
      const used = result.app === 'notepad' ? '记事本' : result.app === 'default' || !result.app ? '默认程序' : result.app;
      return `已用${used}打开：${result.path ?? path}。窗口出现后可以用 list_windows / read_window 继续操作。`;
    }
    if (action === 'list') {
      const result = await call<FileResult>(desktopPetShellRuntime.listDirectory({ limit: LIST_LIMIT, path }));
      if (!result.ok) return `失败：${result.error ?? '读不了这个文件夹'}`;
      const entries = result.entries ?? [];
      return [`${path}（${result.totalEntryCount ?? entries.length} 项${result.truncated ? `，只列出前 ${entries.length} 项` : ''}）：`, ...entries.map(formatEntry)].join('\n') || '（空文件夹）';
    }
    if (action === 'read') {
      const offset = Math.max(0, Math.round(Number(args.offset) || 0));
      if (DOCUMENT.test(path)) return readDocumentText(path, offset);
      const result = await call<FileResult>(desktopPetShellRuntime.readTextFile({ maxBytes: READ_MAX_BYTES, path }));
      // Text with two bytes per letter (Notepad's old "Unicode") looks like a program to the first reader.
      if (!result.ok && /binary/u.test(result.error ?? '')) return readDocumentText(path, offset);
      if (!result.ok) return `失败：${result.error ?? '读不了这个文件'}`;
      const content = result.text ?? result.content ?? '';
      // Older Chinese programs wrote GBK, which comes out as question marks when read as UTF-8.
      // A file over half a megabyte came only in part: the other way reads all of it.
      if (content.includes('\uFFFD') || result.truncated) {
        const whole = await readDocumentText(path, offset);
        if (!whole.startsWith('失败')) return whole;
        if (result.truncated) return `${sliceText(content, offset)}\n（这个文件太大，只读到前面一部分，后面的没有读到。照实告诉用户。）`;
      }
      return sliceText(content || '（文件是空的）', offset);
    }
    if (action === 'edit') return editFileText(runtime, path, args);
    if (action === 'write' && WRITABLE_DOCUMENT.test(path)) return writeDocument(runtime, path, args);
    const change = CHANGE_ACTIONS[action];
    if (!change) return `不支持的 action “${action}”。`;
    const newName = str(args, 'new_name');
    const to = str(args, 'to');
    if (action === 'rename' && !newName) return 'rename 需要 new_name。';
    if ((action === 'move' || action === 'copy') && !to) return `${action} 需要 to（目标文件夹）。`;
    const content = typeof args.text === 'string' ? args.text : null;
    const mode = str(args, 'mode') === 'append' || str(args, 'mode') === 'overwrite' ? str(args, 'mode') : 'create';
    if (action === 'write' && content === null) return 'write 需要 text（要写的内容）。';
    const request = {
      action: change.service,
      ...(action === 'create_folder' || action === 'write' ? { destinationPath: path } : { sourcePath: path }),
      ...(action === 'write' ? { text: content, writeMode: mode } : {}),
      ...(newName ? { newName } : {}),
      ...(to ? { destinationDirectory: to } : {}),
    };
    const preview = await call<FileResult>(desktopPetShellRuntime.executeFileManagementAction({ ...request, dryRun: true }));
    if (!preview.ok) return `失败：${preview.error ?? '无法执行'}`;
    if (action !== 'create_folder' && action !== 'write' && preview.sourceExists === false) return `失败：找不到 ${path}。`;
    const target = preview.destinationPath ? ` → ${preview.destinationPath}` : '';
    const writeLabel = mode === 'append' ? '追加到文件' : mode === 'overwrite' ? '覆盖文件' : '新建文件';
    const title = action === 'write'
      ? `${writeLabel}：${path}`
      : `${change.label}：${action === 'create_folder' ? path : `${path}${target}`}`;
    const writePreview = action === 'write' && content !== null ? `内容：${content.length > 120 ? `${content.slice(0, 120)}…` : content}` : '';
    const approved = await runtime.requestApproval({
      detail: [title, writePreview, preview.willOverwrite ? '注意：目标位置已有同名文件，会被覆盖。' : ''].filter(Boolean).join('\n'),
      // Deleting (even to the Recycle Bin) and overwriting ask every time.
      irreversible: action === 'trash' || Boolean(preview.willOverwrite),
      title,
    });
    if (!approved) return '用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。';
    const result = await call<FileResult>(desktopPetShellRuntime.executeFileManagementAction(request));
    return result.ok
      ? action === 'write'
        ? `已${writeLabel}：${result.destinationPath ?? path}`
        : `已${change.label}：${result.sourcePath ?? path}${result.destinationPath ? ` → ${result.destinationPath}` : ''}`
      : `失败：${result.error ?? '执行失败'}`;
  },
};
