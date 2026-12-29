const fs = require('fs');
const path = require('path');
const { ARCHIVE, planUnzip, planZip, unzip, zip } = require('./archiveService.cjs');
const { bigFolderSize } = require('./bigFolderSize.cjs');
const { editFile } = require('./fileEditing.cjs');
const { folderSize, recentFiles, searchContent, textOf } = require('./fileLooking.cjs');
const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');
const { namePattern, searchNames } = require('./nameSearch.cjs');
const { READERS, WRITERS } = require('./officeDocuments.cjs');
const { createRecycleBinService } = require('./recycleBinService.cjs');

// The part of the files tool that the older file service does not do (12-25). Private places
// (keys, browser logins, the app's own data) stay closed here too.

/** One go: a text of twenty thousand characters took two (12-25, user). A novel still comes in parts. */
const READ_CHARS = 60_000;
const NOTEPAD_TEXT = /\.(?:txt|log|ini)$/iu;
const literal = (value) => `'${String(value).replace(/'/gu, "''")}'`;

function createFileControlService({ bigSize = bigFolderSize, searchByName = searchNames, dryRun = isDryRun(), isSensitivePath, log, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  const bin = createRecycleBinService({ dryRun, runScript });

  /** A full path that is there and not private. */
  function place(value) {
    const wanted = String(value ?? '').trim();
    if (!path.isAbsolute(wanted)) throw new Error('需要完整的绝对路径。');
    const full = path.resolve(wanted);
    if (isSensitivePath(full)) throw new Error('这个位置存放着私密数据，不能用。');
    if (!fs.existsSync(full)) throw new Error(`找不到 ${full}。`);
    return full;
  }
  const folderFor = (to) => (to ? (/\.zip$/iu.test(to) ? (place(path.dirname(to)), path.resolve(to)) : place(to)) : undefined);

  async function readDocument({ offset = 0, path: target }) {
    const file = place(target);
    const text = await textOf(file, fs.statSync(file).size);
    if (text === null) throw new Error('这种文件读不出文字。');
    const from = Math.max(0, Math.round(Number(offset) || 0));
    return { length: text.length, ok: true, text: text.slice(from, from + READ_CHARS), to: Math.min(text.length, from + READ_CHARS) };
  }

  async function writeDocument({ overwrite, path: target, text }) {
    const file = path.resolve(String(target ?? ''));
    const write = WRITERS[path.extname(file).toLowerCase()];
    if (!write || !path.isAbsolute(String(target ?? ''))) throw new Error('只能写 .docx 和 .xlsx。');
    place(path.dirname(file));
    if (isSensitivePath(file)) throw new Error('这个位置不能写。');
    await fs.promises.writeFile(file, write(String(text ?? '')), { flag: overwrite ? 'w' : 'wx' }).catch((error) => { throw new Error(error.code === 'EEXIST' ? '已经有同名文件了。' : error.code === 'EBUSY' || error.code === 'EPERM' ? '这个文件正开着，先关掉它。' : error.message); });
    return { ok: true, path: file };
  }

  const printerScript = `$printer = Get-CimInstance Win32_Printer -Filter 'Default=TRUE' | Select-Object -First 1`;
  async function printInfo({ path: target }) {
    const file = place(target);
    const info = await runJson(`${printerScript}\n@{ printer = [string]$printer.Name; offline = [bool]$printer.WorkOffline; can = $${NOTEPAD_TEXT.test(file)} -or [bool](@((New-Object Diagnostics.ProcessStartInfo ${literal(file)}).Verbs | Where-Object { $_ -match '^print$' }).Count) } | ConvertTo-Json -Compress`);
    return { ok: true, ...info };
  }
  async function print({ path: target }) {
    const file = place(target);
    if (dryRun) return { dryRun, ok: true };
    // The Notepad of Windows 11 offers no print command for its files, but still takes /p.
    const start = NOTEPAD_TEXT.test(file) ? `Start-Process notepad.exe -ArgumentList '/p', ${literal(`"${file}"`)}` : `Start-Process -FilePath ${literal(file)} -Verb Print -WindowStyle Minimized`;
    await runJson(`${start}\n@{ ok = $true } | ConvertTo-Json -Compress`, 20_000);
    return { ok: true };
  }

  const actions = {
    bin_empty: () => bin.empty(),
    bin_list: async () => { const items = await bin.list(); return { bytes: items.reduce((sum, item) => sum + item.size, 0), items: items.slice(0, 40), ok: true, total: items.length }; },
    bin_restore: ({ query }) => bin.restore(String(query ?? '').trim()),
    edit: ({ check, edits, path: target }) => editFile(place(target), { check, edits }),
    print,
    print_info: printInfo,
    read_document: readDocument,
    recent: ({ days, path: target }) => recentFiles(place(target), { days: Number(days) || 0, isSensitivePath }),
    search_content: ({ path: target, query }) => { if (!String(query ?? '').trim()) throw new Error('要找什么字没有说。'); return searchContent(place(target), String(query).trim(), { isSensitivePath }); },
    // No place given: all drives at once. In a process of its own, so the pet does not stand still.
    search_name: async ({ path: target, query }) => {
      if (!String(query ?? '').trim()) throw new Error('要找的名字没有说。');
      const found = await searchByName({ pattern: namePattern(query), roots: target ? [place(target)] : [] });
      const entries = found.entries.filter((entry) => !isSensitivePath(entry.path));
      return { complete: found.complete, looked: found.looked, matches: entries.slice(0, 40), ok: true, total: entries.length };
    },
    size: async ({ path: target }) => {
      const folder = place(target);
      const quick = await folderSize(folder, { isSensitivePath, seconds: 3 });
      return quick.ok && !quick.complete ? bigSize(folder).catch(() => folderSize(folder, { isSensitivePath })) : quick;
    },
    unzip: ({ path: target, to }) => { const file = place(target); if (!ARCHIVE.test(file)) throw new Error('这不是压缩包。'); return unzip(file, planUnzip(file, folderFor(to))); },
    unzip_plan: ({ path: target, to }) => { const file = place(target); if (!ARCHIVE.test(file)) throw new Error('这不是压缩包。'); return { ok: true, path: planUnzip(file, folderFor(to)) }; },
    write_document: writeDocument,
    zip: ({ paths, to }) => { const sources = paths.map(place); return zip(sources, planZip(sources, folderFor(to))); },
    zip_plan: ({ paths, to }) => { if (!Array.isArray(paths) || !paths.length) throw new Error('要压缩什么没有说。'); return { ok: true, path: planZip(paths.map(place), folderFor(to)) }; },
  };

  return async function control(request = {}) {
    if (!Object.hasOwn(actions, request.action)) return { error: `不支持的动作：${request.action}`, ok: false };
    try {
      const result = await actions[request.action](request);
      log?.('files', { action: request.action, ok: result.ok });
      return result;
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { DOCUMENT_EXTENSIONS: Object.keys(READERS), createFileControlService };
