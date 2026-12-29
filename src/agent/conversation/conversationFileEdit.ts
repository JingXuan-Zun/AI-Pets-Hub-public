import { computerControl, type FileTextChange, type FileTextEdit } from '../../platform-capabilities/computerControlTypes';
import type { ConversationToolRuntime } from './conversationToolContract';

// Changing a few words of a file (12-28). Before this, one phone number in a document meant writing
// all of it again: slow for a long text, and a Word file lost its layout.

/** Files that run when opened: a change in one is asked about every time. */
const RUNS = /\.(?:bat|cmd|ps1|psm1|vbs|js|cjs|mjs|py|reg|sh)$/iu;
/** Losing more than this is no small change any more, so "今天都允许" does not cover it. */
const SMALL_LOSS = 200;

const nameOf = (path: string) => path.split(/[\\/]/u).pop() ?? path;
const clip = (text: string, max = 160) => { const line = text.replace(/\r?\n/gu, ' ⏎ '); return line.length > max ? `${line.slice(0, max)}…` : line; };

/** `edits` as she wrote it: a list, one object, or JSON as text; `find` + `text` beside it count as one. */
export function readEdits(args: Record<string, unknown>): FileTextEdit[] {
  let value = args.edits;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { value = undefined; } }
  const list = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : typeof args.find === 'string' ? [args] : [];
  return list.flatMap((item) => {
    const edit = item as Record<string, unknown>;
    return typeof edit?.find === 'string' && edit.find ? [{ ...(edit.all === true ? { all: true } : {}), find: edit.find, text: typeof edit.text === 'string' ? edit.text : '' }] : [];
  });
}

const whereOf = (item: FileTextChange) => `${item.sheet ? `「${item.sheet}」` : ''}第 ${item.line} 行`;

export async function editFileText(runtime: Pick<ConversationToolRuntime, 'requestApproval'>, path: string, args: Record<string, unknown>): Promise<string> {
  const edits = readEdits(args);
  if (!edits.length) return 'edit 需要 edits：每处写 find（文件里的原文，照抄）和 text（改成什么，写空就是删掉）。';
  const request = { action: 'edit', edits, kind: 'files' as const, path };
  const plan = await computerControl({ ...request, check: true });
  if (!plan.ok) return `失败：${plan.error ?? '改不了这个文件'}`;
  const changes = plan.changes ?? [];
  const title = `改文件里的 ${changes.length} 处：${path}`;
  const lost = changes.reduce((sum, item) => sum + Math.max(0, item.before.length - item.after.length), 0);
  const approved = await runtime.requestApproval({
    detail: [title, ...changes.slice(0, 12).map((item) => `${whereOf(item)}：「${clip(item.before)}」→ ${item.after ? `「${clip(item.after)}」` : '删掉'}`), changes.length > 12 ? `……还有 ${changes.length - 12} 处` : ''].filter(Boolean).join('\n'),
    irreversible: changes.length > 1 || lost > SMALL_LOSS || RUNS.test(path),
    title,
  });
  if (!approved) return '用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。';
  const result = await computerControl(request);
  if (!result.ok) return `失败：${result.error ?? '没有改成'}`;
  return `改好了 ${nameOf(path)}：${(result.changes ?? []).length} 处（${(result.changes ?? []).slice(0, 8).map(whereOf).join('、')}），别的内容和排版没动。${result.formulas ? '表格里的公式要等用 Excel 打开时才会重新算，现在 read 到的还是旧结果。' : ''}`;
}
