const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');
const { createProgramBelongings } = require('./programBelongings.cjs');

// What starts with the computer, what is installed, removing and installing programs (12-25).
// Removing opens the program's own uninstaller, so the user sees it and can still stop. Installing
// goes through winget, Microsoft's own package list: no download pages, no look-alike sites.

const STARTUP = String.raw`
$roots = @(
  @{ run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'; admin = $false },
  @{ run = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'; admin = $true },
  @{ run = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32'; admin = $true }
)
$items = @()
function Test-DesktopPetStartup($key, $name) { $data = (Get-Item -LiteralPath $key -ErrorAction SilentlyContinue).GetValue($name); if ($data) { ($data[0] -band 1) -eq 0 } else { $true } }
foreach ($root in $roots) {
  $key = Get-Item -LiteralPath $root.run -ErrorAction SilentlyContinue
  if ($key) { foreach ($name in $key.GetValueNames()) { if ($name) { $items += @{ kind = 'run'; name = $name; command = [string]$key.GetValue($name); on = Test-DesktopPetStartup $root.approved $name; admin = $root.admin; approved = $root.approved } } } }
}
$folders = @(@{ path = [Environment]::GetFolderPath('Startup'); root = 'HKCU:'; admin = $false }, @{ path = [Environment]::GetFolderPath('CommonStartup'); root = 'HKLM:'; admin = $true })
foreach ($folder in $folders) {
  $approved = "$($folder.root)\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder"
  Get-ChildItem -LiteralPath $folder.path -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object { $items += @{ kind = 'folder'; name = $_.BaseName; entry = $_.Name; command = $_.FullName; on = Test-DesktopPetStartup $approved $_.Name; admin = $folder.admin; approved = $approved } }
}
# Store apps keep their own switch: 2 on, 0 and 1 off.
$store = 'HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData'
Get-ChildItem -LiteralPath $store -ErrorAction SilentlyContinue | ForEach-Object { $family = $_.PSChildName; Get-ChildItem -LiteralPath $_.PSPath -ErrorAction SilentlyContinue | ForEach-Object { $state = $_.GetValue('State'); if ($null -ne $state -and $_.GetValueNames() -contains 'State' -and $_.GetValueNames() -contains 'UserEnabledStartupOnce') { $items += @{ kind = 'store'; name = ($family -split '_')[0]; command = $family; on = ($state -eq 2); admin = $false; approved = $_.Name } } } }
`;
const STARTUP_LIST = '@{ items = @($items) } | ConvertTo-Json -Depth 4 -Compress';

const INSTALLED = String.raw`
$programs = @()
foreach ($root in 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') {
  Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue | ForEach-Object {
    $name = [string]$_.GetValue('DisplayName'); $remove = [string]$_.GetValue('UninstallString')
    if ($name -and $remove -and $_.GetValue('SystemComponent') -ne 1 -and -not $_.GetValue('ParentKeyName')) { $programs += @{ kind = 'program'; id = $_.Name; name = $name; publisher = [string]$_.GetValue('Publisher'); version = [string]$_.GetValue('DisplayVersion'); location = [string]$_.GetValue('InstallLocation'); icon = [string]$_.GetValue('DisplayIcon'); mb = [int]([double]$_.GetValue('EstimatedSize') / 1024); remove = $remove } }
  }
}
$packages = @{}; Get-AppxPackage -ErrorAction SilentlyContinue | Where-Object { -not $_.IsFramework -and -not $_.NonRemovable -and $_.SignatureKind -ne 'System' } | ForEach-Object { $packages[$_.PackageFamilyName] = $_ }
Get-StartApps | ForEach-Object { $family = ($_.AppID -split '!')[0]; if ($packages.ContainsKey($family)) { $package = $packages[$family]; $packages.Remove($family); $programs += @{ kind = 'store'; id = $package.PackageFullName; name = $_.Name; publisher = $package.PublisherDisplayName; version = [string]$package.Version; mb = 0; remove = '' } } }
@{ programs = $programs } | ConvertTo-Json -Depth 4 -Compress`;

/** Typing Chinese and the virus protection hang on these. */
const NEEDED = /^(?:ctfmon|SecurityHealth)$/iu;
const literal = (value) => `'${String(value).replace(/'/gu, "''")}'`;
const plain = (text) => String(text ?? '').replace(/\.exe$/iu, '').replace(/[\s\-_.]+/gu, '').toLowerCase();
const named = (items, words) => {
  const wanted = plain(words);
  if (!wanted) return [];
  const exact = items.filter((item) => plain(item.name) === wanted);
  return exact.length ? exact : items.filter((item) => plain(item.name).includes(wanted) || (plain(item.name).length >= 3 && wanted.includes(plain(item.name))));
};

/** The program and arguments of an UninstallString: quoted, with blanks, or MsiExec (/I means repair there). */
function parseUninstall(command) {
  const text = command.trim();
  const msi = /^"?(?:[a-z]:\\[^"]*\\)?msiexec(?:\.exe)?"?\s+.*(\{[0-9a-f-]{36}\})/iu.exec(text);
  if (msi) return { args: `/x ${msi[1]}`, file: 'msiexec.exe' };
  const quoted = /^"([^"]+)"\s*(.*)$/u.exec(text);
  if (quoted) return { args: quoted[2], file: quoted[1] };
  const bare = /^(.+?\.(?:exe|cmd|bat))(?:\s+(.*))?$/iu.exec(text);
  return bare ? { args: bare[2] ?? '', file: bare[1] } : null;
}

/** winget answers with a table for people; an id is the first word with a dot in it. */
function parseWingetTable(text) {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => /^-{10,}$/u.test(line.trim()));
  return (start < 0 ? [] : lines.slice(start + 1)).map((line) => /^(.+?)\s+((?=[\p{L}\d+_-]*\p{L})[\p{L}\d][\p{L}\d+_-]*(?:\.[\p{L}\d+_-]+)+)\s+(\S+)/u.exec(line)).filter(Boolean).map(([, name, id, version]) => ({ id, name: name.trim(), version }));
}

const WINGET_CODES = { 2316632065: '下载失败，可能是网络问题。', 2316632084: '没有找到这个软件。', 2316632107: '这台电脑上已经装了，而且是最新的。', 2316632106: '安装程序没有成功。', 2316632161: '安装被取消了。' };

function runWinget(args, timeout) {
  return new Promise((resolve) => {
    execFile('winget.exe', [...args, '--accept-source-agreements', '--disable-interactivity'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout, windowsHide: true }, (error, stdout) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code >>> 0 : error.code) : 0, killed: Boolean(error?.killed), stdout: String(stdout ?? '') });
    });
  });
}

/** Windows does not let a folder be renamed while something in it is open or running. */
function folderIsBusy(folder) {
  const aside = `${folder}.~${process.pid}`;
  try { fs.renameSync(folder, aside); } catch { return fs.existsSync(folder); }
  fs.renameSync(aside, folder);
  return false;
}

function createProgramManageService({ belongings = createProgramBelongings(), busy = folderIsBusy, dryRun = isDryRun(), log, ownNames = [], platform = process.platform, recordsFile = '', runScript, trashItem, winget = runWinget } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  const startupItems = async () => (await runJson(`${STARTUP}\n${STARTUP_LIST}`, 20_000)).items;
  const installed = async () => (await runJson(INSTALLED, 40_000)).programs;
  const shortProgram = ({ mb, name, publisher, version }) => ({ mb, name, publisher, version });

  // What belonged to the programs removed lately, kept over a restart: "is anything left?" is often
  // asked later, when neither the list of Windows nor the launcher's settings are there any more.
  let records = [];
  try { records = recordsFile ? JSON.parse(fs.readFileSync(recordsFile, 'utf8')) : []; } catch { /* none yet */ }
  const isOwn = (program) => ownNames.some((own) => plain(program.name).includes(plain(own)));
  let looked = null;
  function remember(record) {
    records = [record, ...records.filter((entry) => entry.name !== record.name)].slice(0, 20);
    if (recordsFile) fs.writeFileSync(recordsFile, JSON.stringify(records));
  }

  /** Before removing: its folders, how big, and whether games hang on it. */
  async function look({ name }) {
    const programs = await installed();
    const matches = named(programs, name).filter((program) => program.name === name && !isOwn(program));
    if (matches.length !== 1) return { error: 'not-found', ok: false };
    const seen = matches[0].kind === 'store' ? { folders: [], games: [], shared: [] } : await belongings.look(matches[0], programs);
    looked = { at: Date.now(), folders: seen.folders.map(({ bytes, data, path: folder, why }) => ({ bytes, data, path: folder, why })), name };
    return { ...seen, mb: matches[0].mb, ok: true };
  }

  /** After removing: is it off the list, and what is still on the disk. */
  async function leftovers({ name }) {
    const programs = await installed();
    const record = named(records, name)[0];
    const listed = programs.some((program) => program.name === (record?.name ?? name));
    if (listed && !record) return { error: 'still-installed', ok: false };
    const others = programs.map((program) => ({ folder: belongings.folderOf(program), name: program.name })).filter((program) => program.name !== record?.name);
    const folders = (await belongings.left(record, name)).filter((entry) => belongings.mayRemove(entry.path, others));
    return { folders, listed, ok: true, recorded: Boolean(record), used: record?.name ?? name };
  }

  /** Removes folders that `leftovers` names, nothing else. */
  async function clean({ name, paths, permanent }) {
    const { error, folders = [], listed } = await leftovers({ name });
    if (error || listed) return { error: 'still-installed', ok: false };
    const wanted = (Array.isArray(paths) ? paths : []).map((target) => folders.find((entry) => entry.path.toLowerCase() === path.resolve(String(target)).toLowerCase()));
    if (!wanted.length || wanted.some((entry) => !entry)) return { error: 'not-a-leftover', folders, ok: false };
    if (dryRun) return { dryRun, folders: wanted, ok: true };
    const done = [];
    for (const entry of wanted) {
      try {
        if (permanent) await fs.promises.rm(entry.path, { force: true, maxRetries: 2, recursive: true });
        else await trashItem(entry.path);
      } catch (problem) {
        // In use (the uninstaller's last window is still open) is not "too big for the Recycle Bin", where
        // Electron refuses instead of deleting for good: only the second is a reason to ask about that.
        if (busy(entry.path)) return { error: 'in-use', folders: done, ok: false, used: entry.path };
        return { error: permanent ? String(problem?.message ?? problem) : 'no-bin', folders: done, ok: false, used: entry.path };
      }
      if (fs.existsSync(entry.path)) return { error: 'in-use', folders: done, ok: false, used: entry.path };
      done.push(entry);
    }
    log?.('programs', { action: 'leftovers removed', count: done.length, permanent: Boolean(permanent) });
    return { folders: done, ok: true };
  }

  async function startupSet({ name, on }) {
    const matches = named(await startupItems(), name);
    if (!matches.length) return { error: 'not-found', ok: false };
    if (new Set(matches.map((item) => item.name)).size > 1) return { error: 'several', ok: false, startup: matches.map((item) => ({ name: item.name, on: item.on })) };
    if (!on && matches.some((item) => NEEDED.test(item.name))) return { error: 'needed', ok: false, used: matches[0].name };
    const change = matches.filter((item) => item.on !== on);
    if (!change.length) return { already: true, ok: true, used: matches[0].name };
    // Entries for all users belong to the administrator.
    if (change.some((item) => item.admin)) return { error: 'admin', ok: false, used: matches[0].name };
    if (dryRun) return { dryRun, ok: true, used: matches[0].name };
    await runJson(`${change.map((item) => (item.kind === 'store'
      ? `Set-ItemProperty -LiteralPath ${literal(`Registry::${item.approved}`)} -Name State -Value ${on ? 2 : 1} -Type DWord`
      : `if (-not (Test-Path -LiteralPath ${literal(item.approved)})) { [void](New-Item -Path ${literal(item.approved)} -Force) }
Set-ItemProperty -LiteralPath ${literal(item.approved)} -Name ${literal(item.entry ?? item.name)} -Type Binary -Value ([byte[]](@(${on ? 2 : 3}, 0, 0, 0) + $(${on ? '[byte[]]::new(8)' : '[BitConverter]::GetBytes([DateTime]::Now.ToFileTime())'})))`)).join('\n')}\n@{ ok = $true } | ConvertTo-Json -Compress`);
    const after = named(await startupItems(), matches[0].name).filter((item) => item.name === matches[0].name);
    return after.every((item) => item.on === on) ? { ok: true, used: matches[0].name } : { error: '没有改成。', ok: false };
  }

  async function find({ name }) {
    const programs = await installed();
    const matches = named(programs, name).filter((program) => !isOwn(program));
    const own = !matches.length && named(programs, name).length > 0;
    return { found: matches.slice(0, 12).map(shortProgram), ok: true, own, total: programs.length };
  }

  async function uninstall({ name }) {
    const matches = named(await installed(), name).filter((program) => program.name === name && !isOwn(program));
    if (matches.length !== 1) return { error: 'not-found', ok: false };
    const [program] = matches;
    if (dryRun) return { dryRun, ok: true };
    if (program.kind === 'store') {
      await runJson(`Remove-AppxPackage -Package ${literal(program.id)}\n@{ ok = $true } | ConvertTo-Json -Compress`, 120_000);
      return { gone: true, ok: true };
    }
    const command = parseUninstall(program.remove);
    if (!command) return { error: 'no-uninstaller', ok: false };
    await runJson(`Start-Process -FilePath ${literal(command.file)}${command.args ? ` -ArgumentList ${literal(command.args)}` : ''}\n@{ ok = $true } | ConvertTo-Json -Compress`, 60_000);
    if (looked?.name === name) remember(looked);
    log?.('programs', { action: 'uninstall started' });
    return { gone: false, ok: true };
  }

  async function search({ name }) {
    const result = await winget(['search', String(name ?? ''), '--source', 'winget'], 60_000);
    if (result.code === 'ENOENT') return { error: 'no-winget', ok: false };
    const found = parseWingetTable(result.stdout).slice(0, 10);
    return found.length || result.code === 2316632084 ? { found, ok: true } : { error: WINGET_CODES[result.code] ?? '没有查到，可能是网络问题。', ok: false };
  }

  async function install({ id }) {
    if (!/^[\p{L}\d][\p{L}\d+_-]*(?:\.[\p{L}\d+_-]+)+$/u.test(String(id ?? ''))) return { error: 'not-found', ok: false };
    if (dryRun) return { dryRun, ok: true };
    const result = await winget(['install', '--id', id, '--exact', '--source', 'winget', '--accept-package-agreements'], 20 * 60_000);
    log?.('programs', { action: 'install', code: result.code });
    if (result.code === 0) return { ok: true };
    return { error: result.killed ? '二十分钟还没装完，停下了。' : WINGET_CODES[result.code] ?? `安装没有成功（代码 ${result.code}）。`, ok: false };
  }

  const actions = { clean, find, install, leftovers, look, search, startup_list: async () => ({ ok: true, startup: (await startupItems()).map(({ admin, name, on }) => ({ admin, name, on })) }), startup_set: startupSet, uninstall };
  return async function control({ action, ...request } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (!Object.hasOwn(actions, action)) return { error: `不支持的动作：${action}`, ok: false };
    try {
      return await actions[action](request);
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createProgramManageService, parseUninstall, parseWingetTable };
