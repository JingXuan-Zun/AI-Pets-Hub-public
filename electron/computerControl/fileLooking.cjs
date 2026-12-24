const fs = require('fs');
const path = require('path');
const { READERS } = require('./officeDocuments.cjs');
const { readPdf } = require('./pdfText.cjs');

// Looking through many files without holding up the app: newest ones, how big things are, what is
// written inside (12-25). Everything has a time limit and says when it did not get to the end.

const SKIPPED = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', '$RECYCLE.BIN', 'System Volume Information']);
const TEXT_FILE = /\.(?:txt|md|csv|tsv|log|json|xml|ya?ml|ini|cfg|conf|html?|css|jsx?|tsx?|cjs|mjs|py|java|cs?|cpp|hp?p?|rs|go|php|rb|sh|ps1|bat|sql|srt|ass|lrc|tex|rtf)$/iu;
const MAX_TEXT = 4 * 1024 * 1024;
const MAX_DOCUMENT = 30 * 1024 * 1024;
const MAX_PDF = 200 * 1024 * 1024;

/** Runs `visit` over many items, a few at a time. */
async function eachAtOnce(items, atOnce, visit) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length) await visit(items[next++]);
  }));
}

async function entriesOf(folder) {
  try {
    return await fs.promises.readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Every file below a folder, links not followed; false when the time ran out. */
async function walk(root, { deadline, depth, isSensitivePath, skip = true, visit }) {
  let level = [root];
  for (let at = 0; level.length && at <= depth; at += 1) {
    const deeper = [];
    await eachAtOnce(level, 16, async (folder) => {
      if (Date.now() > deadline || isSensitivePath(folder)) return;
      for (const entry of await entriesOf(folder)) {
        const full = path.join(folder, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) { if (!skip || !SKIPPED.has(entry.name)) deeper.push(full); } else if (entry.isFile()) await visit(full, entry.name);
      }
    });
    if (Date.now() > deadline) return false;
    level = deeper;
  }
  return true;
}

const statOf = (file) => fs.promises.stat(file).catch(() => null);

/** The newest files, by when they arrived: something unpacked or copied keeps its old date. */
async function recentFiles(root, { days, isSensitivePath, limit = 30, seconds = 12 }) {
  const since = days > 0 ? Date.now() - days * 86_400_000 : 0;
  const found = [];
  const complete = await walk(root, { deadline: Date.now() + seconds * 1000, depth: 3, isSensitivePath, visit: async (file, name) => {
    if (/^(?:desktop\.ini|thumbs\.db)$/iu.test(name)) return;
    const stat = await statOf(file);
    const at = stat ? Math.max(stat.mtimeMs, stat.birthtimeMs || 0) : 0;
    if (stat && at >= since) found.push({ kind: 'file', modifiedAt: at, path: file, sizeBytes: stat.size });
  } });
  found.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return { complete, entries: found.slice(0, limit), ok: true, total: found.length };
}

/** How big a folder is and what in it takes the most. */
async function folderSize(root, { isSensitivePath, limit = 15, seconds = 25 }) {
  const stat = await statOf(root);
  if (!stat) return { error: '找不到这个位置。', ok: false };
  if (stat.isFile()) return { bytes: stat.size, complete: true, entries: [], files: 1, ok: true };
  const deadline = Date.now() + seconds * 1000;
  const parts = [];
  let files = 0;
  let complete = true;
  // The parts share the time; a part that did not finish shows what was counted so far.
  await eachAtOnce((await entriesOf(root)).filter((entry) => !entry.isSymbolicLink()), 8, async (entry) => {
    const full = path.join(root, entry.name);
    if (!entry.isDirectory()) {
      const size = (await statOf(full))?.size ?? 0;
      files += 1;
      parts.push({ bytes: size, kind: 'file', path: full });
      return;
    }
    let bytes = 0;
    const finished = await walk(full, { deadline, depth: 60, isSensitivePath: () => false, skip: false, visit: async (file) => {
      // Not `bytes += await …`: many run at once, and that adds to a sum read before the wait.
      const size = (await statOf(file))?.size ?? 0;
      bytes += size;
      files += 1;
    } });
    complete &&= finished;
    parts.push({ bytes, kind: 'directory', partial: !finished, path: full });
  });
  void isSensitivePath;
  parts.sort((a, b) => b.bytes - a.bytes);
  return { bytes: parts.reduce((sum, part) => sum + part.bytes, 0), complete, entries: parts.slice(0, limit), files, ok: true };
}

async function textOf(file, size) {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.pdf') return size <= MAX_PDF ? readPdf(await fs.promises.readFile(file)) : null;
  if (READERS[extension]) return size <= MAX_DOCUMENT ? READERS[extension](await fs.promises.readFile(file)) : null;
  if (!TEXT_FILE.test(file) || size > MAX_TEXT) return null;
  const bytes = await fs.promises.readFile(file);
  return bytes.includes(0) ? null : decodeText(bytes);
}

/** UTF-8, or the encoding older Chinese programs wrote (GB18030). */
function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

/** Files that contain the words, with the line around them. */
async function searchContent(root, query, { isSensitivePath, limit = 30, seconds = 20 }) {
  const wanted = query.toLowerCase();
  const matches = [];
  let looked = 0;
  const complete = await walk(root, { deadline: Date.now() + seconds * 1000, depth: 6, isSensitivePath, visit: async (file) => {
    if (matches.length >= limit || (!TEXT_FILE.test(file) && !READERS[path.extname(file).toLowerCase()] && !/\.pdf$/iu.test(file)) || isSensitivePath(file)) return;
    const stat = await statOf(file);
    const text = stat ? await textOf(file, stat.size).catch(() => null) : null;
    if (text === null) return;
    looked += 1;
    const at = text.toLowerCase().indexOf(wanted);
    if (at >= 0) matches.push({ kind: 'file', modifiedAt: stat.mtimeMs, path: file, sizeBytes: stat.size, snippet: text.slice(Math.max(0, at - 30), at + query.length + 50).replace(/\s+/gu, ' ').trim() });
  } });
  return { complete: complete && matches.length < limit, looked, matches, ok: true };
}

module.exports = { decodeText, folderSize, recentFiles, searchContent, textOf };
