const fs = require('fs');
const path = require('path');
const { execFileAsync } = require('../appLauncher/processBridge.cjs');
const { spawnScript } = require('./jsonScript.cjs');

// Packing and unpacking (12-25). Never over something that is there: a new name gets a number.

const TIMEOUT_MS = 10 * 60_000;
const quote = (value) => `'${String(value).replace(/'/gu, "''")}'`;

/** Its own PowerShell: a big archive must not hold one of the shared workers. */
async function runScript(script, execFile = execFileAsync) {
  try {
    return await spawnScript(script, TIMEOUT_MS, execFile);
  } catch (error) {
    throw new Error(error?.killed ? '太大了，十分钟还没弄完，停下了。' : archiveError(String(error?.stdout ?? '') + String(error?.stderr ?? error?.message ?? '')));
  }
}

function archiveError(text) {
  if (/encrypt|password|密码|加密/iu.test(text)) return '这个压缩包有密码，解不开。';
  if (/space|磁盘空间/iu.test(text)) return '磁盘空间不够。';
  if (/central directory|corrupt|invalid|unrecognized|损坏/iu.test(text)) return '这个压缩包坏了，或者不是支持的格式。';
  if (/denied|拒绝访问|being used|正由另一进程/iu.test(text)) return '有文件正被别的程序用着，或者没有权限。';
  return '没有弄成。';
}

function freeName(folder, base, extension = '') {
  for (let number = 1; ; number += 1) {
    const candidate = path.join(folder, `${base}${number > 1 ? ` (${number})` : ''}${extension}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

/** Where the new archive goes: `to` may be a folder or the full name of the .zip. */
function planZip(sources, to) {
  const first = sources[0];
  const base = sources.length === 1 ? path.basename(first, fs.statSync(first).isDirectory() ? '' : path.extname(first)) : path.basename(path.dirname(first)) || '压缩包';
  if (/\.zip$/iu.test(to ?? '')) return freeName(path.dirname(to), path.basename(to, path.extname(to)), '.zip');
  return freeName(to || path.dirname(first), base, '.zip');
}

async function zip(sources, target, run = runScript) {
  const partial = `${target}.part`;
  try {
    // UTF-8 names, so Chinese file names open right everywhere.
    await run(`Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open(${quote(partial)}, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)
try {
  foreach ($source in @(${sources.map(quote).join(', ')})) {
    $item = Get-Item -LiteralPath $source -Force
    if (-not $item.PSIsContainer) { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $item.FullName, $item.Name); continue }
    $root = $item.FullName.TrimEnd('\\')
    [void]$archive.CreateEntry($item.Name + '/')
    foreach ($file in [IO.Directory]::EnumerateFiles($root, '*', 'AllDirectories')) { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file, $item.Name + $file.Substring($root.Length).Replace('\\', '/')) }
  }
} finally { $archive.Dispose() }`);
    fs.renameSync(partial, target);
    return { ok: true, path: target, sizeBytes: fs.statSync(target).size };
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

const planUnzip = (source, to) => freeName(to || path.dirname(source), path.basename(source).replace(/\.(?:tar\.(?:gz|bz2|xz)|[^.]+)$/iu, '') || '解压');

async function unzip(source, target, run = runScript, execFile = execFileAsync) {
  fs.mkdirSync(target, { recursive: true });
  try {
    if (/\.zip$/iu.test(source)) {
      // Names from older Chinese programs are GBK; an entry marked UTF-8 is read as UTF-8 anyway.
      // .NET refuses entries that would land outside the folder.
      await run(`Add-Type -AssemblyName System.IO.Compression.FileSystem\n[IO.Compression.ZipFile]::ExtractToDirectory(${quote(source)}, ${quote(target)}, [Text.Encoding]::GetEncoding(936))`);
    } else {
      await execFile('tar.exe', ['-xf', source, '-C', target], { timeout: TIMEOUT_MS, windowsHide: true }).catch((error) => { throw new Error(archiveError(String(error?.stderr ?? error?.message ?? ''))); });
    }
    const inside = fs.readdirSync(target);
    if (!inside.length) throw new Error('解开后是空的，可能不是支持的格式。');
    return { count: inside.length, entryNames: inside.slice(0, 12), ok: true, path: target };
  } catch (error) {
    // Only the folder made a moment ago, with what was half unpacked.
    fs.rmSync(target, { force: true, recursive: true });
    throw error;
  }
}

module.exports = { ARCHIVE: /\.(?:zip|7z|rar|tar|tgz|gz|bz2|xz)$/iu, archiveError, planUnzip, planZip, unzip, zip };
