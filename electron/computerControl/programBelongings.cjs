const fs = require('fs');
const os = require('os');
const path = require('path');
const { bigFolderSize } = require('./bigFolderSize.cjs');
const { escapeRegex, searchNames } = require('./nameSearch.cjs');

// What belongs to an installed program on the disk (12-26, user: "这次卸载只卸载了启动器，游戏本身是没有
// 卸载的"). Many games come with a launcher: the list of Windows knows the launcher, the game lies in a
// folder of its own, and removing the one leaves the other. So this looks BEFORE uninstalling, while
// the launcher's own settings still say where the game is, and again afterwards. Nothing here is made
// for one launcher.

const SAME_NAME_SKIP = /^(?:games?|launcher|apps?|programs?|client|data|bin|common|files|tools|update|setup|游戏|启动器|客户端)$/iu;
const LAUNCHER_WORDS = /(?:[\s_\-.]*(?:launcher|启动器|游戏盒子?|客户端|client|installer|setup|cn|global|os|x64|x86|win64|win32|v?\d+(?:\.\d+)*))+$/iu;
const UNINSTALLER = /(?:unins|uninst|卸载|remove|setup|installer)[^\\]*\.exe$/iu;
const NEVER_FROM_SETTINGS = /^(?:downloads?|下载|temp|tmp|cache|caches|logs?|games?|游戏|documents|文档|desktop|桌面|program files(?: \(x86\))?|视频|videos?|图片|pictures?|音乐|music)$/iu;
const GAME_PATH_KEY = /(?:game|install|library|client|游戏|安装)[\w\s\-.]{0,24}(?:path|dir|directory|folder|root|location|路径|目录)["'\s]*[:=>]["'\s]*$/iu;
const LAUNCHER = /launcher|启动器|游戏平台/iu;
const SETTINGS_FILE = /\.(?:json|ini|cfg|conf|config|xml|ya?ml|toml|txt)$/iu;
const MB = 1024 * 1024;

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const inside = (child, parent) => path.resolve(child).toLowerCase().startsWith(`${path.resolve(parent).toLowerCase().replace(/\\$/u, '')}\\`);
const plain = (text) => String(text ?? '').replace(/[\s\-_.·：:]+/gu, '').toLowerCase();
const isFolder = (target) => { try { return fs.lstatSync(target).isDirectory(); } catch { return false; } };

/** Folders that belong to Windows, to every program or to the user: never "the folder of a program". */
function createFolderRules({ env = process.env, home = os.homedir(), isSensitivePath = () => false } = {}) {
  const windows = env.SystemRoot || 'C:\\Windows';
  const programData = env.ProgramData || 'C:\\ProgramData';
  const programFiles = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].filter(Boolean);
  const appData = [env.APPDATA || path.join(home, 'AppData', 'Roaming'), env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), path.join(home, 'AppData', 'LocalLow')];
  const personal = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'OneDrive'].map((name) => path.join(home, name));
  const whole = [windows, path.join(programData, 'Microsoft'), path.join(programData, 'Package Cache'), ...programFiles.flatMap((folder) => [path.join(folder, 'Common Files'), path.join(folder, 'WindowsApps'), path.join(folder, 'Windows Defender')]), ...appData.map((folder) => path.join(folder, 'Microsoft'))];
  // Where games and programs are put; elsewhere a folder deep inside something else only shares the name
  // (a plugin called Steam inside Unreal Engine).
  const library = /\\(?:steamapps\\common|epic games|wegameapps|xboxgames|gog games|games|my games|游戏|program files(?: \(x86\))?|programs)$/iu;
  const only = [programData, ...programFiles, home, path.dirname(home), path.join(home, 'AppData'), ...appData, path.join(appData[1], 'Programs'), path.join(appData[1], 'Temp'), ...personal];
  return {
    /** Saves and settings, not the program itself. */
    isData: (target) => (inside(target, programData) || appData.some((folder) => inside(target, folder))) && !inside(target, path.join(appData[1], 'Programs')),
    isPersonal: (target) => (same(target, home) || inside(target, home)) && !inside(target, path.join(home, 'AppData')),
    isUsualPlace: (target) => path.resolve(target).split('\\').length <= 4 || library.test(path.dirname(path.resolve(target))),
    isProtected: (target) => {
      const full = path.resolve(target);
      return path.parse(full).root === full || isSensitivePath(full) || whole.some((folder) => same(full, folder) || inside(full, folder))
        || only.some((folder) => same(full, folder) || inside(folder, full)) || /\\steamapps(?:\\common)?$/iu.test(full);
    },
  };
}

/** The file at the start of an icon or uninstall entry: "C:\a b\x.exe",0 */
function fileOf(entry) {
  const text = String(entry ?? '').trim();
  return /^"([^"]+)"/u.exec(text)?.[1] ?? /^(.+?\.(?:exe|ico|dll|cmd|bat))(?:$|[\s,])/iu.exec(text)?.[1] ?? '';
}

/** Where a program lies. A game that is removed through its launcher does not own the launcher's folder. */
function folderOf(program, rules) {
  const uninstaller = fileOf(program.remove);
  const icon = fileOf(program.icon);
  const candidates = [String(program.location ?? '').replace(/^"|"$/gu, ''), UNINSTALLER.test(uninstaller) ? path.dirname(uninstaller) : '', /\.exe$/iu.test(icon) ? path.dirname(icon) : ''];
  const folder = candidates.map((value) => value.trim()).find((value) => value && path.isAbsolute(value) && !rules.isProtected(value) && isFolder(value));
  return folder ? path.resolve(folder).replace(/\\$/u, '') : '';
}

/** "SilverPalaceLauncherCN" and "白银之城启动器" are about "SilverPalace" and "白银之城". */
function coreNames(names) {
  const found = new Map();
  for (const name of names) {
    const core = String(name ?? '').replace(/[（(][^）)]*[）)]/gu, ' ').trim().replace(LAUNCHER_WORDS, '').trim();
    const key = plain(core);
    if (!key || SAME_NAME_SKIP.test(core) || key.length < (/\p{Script=Han}/u.test(core) ? 2 : 5)) continue;
    found.set(key, core);
  }
  return [...found.values()];
}

/** Folders named exactly like the program (with or without launcher, CN …), a few levels down on every drive. */
const exactNamePattern = (cores) => `^(?:${cores.map((core) => core.split(/[\s\-_.·：:]+/u).map(escapeRegex).join('[\\s\\-_.·：:]*')).join('|')})(?:[\\s_\\-.]*(?:launcher|启动器|game|游戏|client|客户端|cn|global))*$`;

/** Every folder that settings files mention. */
function foldersInSettings(folder, { depth = 2, limit = 60 } = {}) {
  const mentioned = new Set();
  const files = [];
  const walk = (current, level) => {
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (level < depth) walk(full, level + 1); } else if (files.length < limit && SETTINGS_FILE.test(entry.name)) files.push(full);
    }
  };
  walk(folder, 0);
  for (const file of files) {
    let text = '';
    try { if (fs.statSync(file).size > MB) continue; text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const found of text.matchAll(/[A-Za-z]:(?:\\\\|\\|\/)[^"'<>|?*\r\n\t;,]{2,200}/gu)) {
      const [match] = found;
      // "gameInstallPath": "D:\\..." says it is the game; a path that was only opened or sent once does not.
      if (!GAME_PATH_KEY.test(text.slice(Math.max(0, found.index - 60), found.index))) continue;
      let target = path.normalize(match.replace(/\\\\/gu, '\\').replace(/\//gu, '\\').trim());
      while (target.length > 3 && !isFolder(target)) target = path.dirname(target);
      if (target.length > 3) mentioned.add(target.replace(/\\$/u, ''));
    }
  }
  return [...mentioned];
}

/** Somebody's project, not an installed game. */
function isSourceFolder(folder) {
  for (let current = folder; path.dirname(current) !== current; current = path.dirname(current)) if (['.git', '.svn', 'package.json'].some((name) => fs.existsSync(path.join(current, name)))) return true;
  return false;
}

function hasProgramInside(folder, depth = 2) {
  let entries = [];
  try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return false; }
  return entries.some((entry) => entry.isFile() && /\.exe$/iu.test(entry.name)) || (depth > 0 && entries.some((entry) => entry.isDirectory() && hasProgramInside(path.join(folder, entry.name), depth - 1)));
}

const hasLauncherInside = (folder) => { try { return fs.readdirSync(folder).some((name) => /(?:launcher|启动器)[^\\]*\.exe$/iu.test(name)); } catch { return false; } };
/** Settings of a few kilobytes are nothing to talk about. */
const worthTelling = (entry) => !entry.data || entry.bytes >= MB;

function createProgramBelongings({ measure = bigFolderSize, rules = createFolderRules(), search = searchNames } = {}) {
  const sized = async (entries) => Promise.all(entries.map(async (entry) => {
    const size = await measure(entry.path, { limit: 4, seconds: 20 }).catch(() => null);
    // What is in it, for the user to recognise: a folder may only share the name.
    return { ...entry, bytes: size?.bytes ?? 0, complete: size?.complete !== false, files: size?.files ?? 0, inside: (size?.entries ?? []).map((item) => path.basename(item.path)) };
  }));

  /** Used by another installed program as well, or around / inside one: not this program's to remove. */
  const takenBy = (target, others) => others.find((other) => other.folder && (same(other.folder, target) || inside(other.folder, target) || inside(target, other.folder)))?.name;

  async function byName(names) {
    const cores = coreNames(names);
    if (!cores.length) return [];
    const found = await search({ depth: 5, foldersOnly: true, limit: 40, pattern: exactNamePattern(cores), seconds: 12 }).catch(() => ({ entries: [] }));
    return found.entries.map((entry) => entry.path).filter((target) => !rules.isPersonal(target) && !rules.isProtected(target) && (rules.isData(target) || rules.isUsualPlace(target)) && !isSourceFolder(target));
  }

  /** The program's folders with their sizes, and the games that would lose their launcher. */
  async function look(program, programs) {
    const others = programs.filter((other) => other !== program && other.id !== program.id).map((other) => ({ folder: folderOf(other, rules), name: other.name, remove: fileOf(other.remove) }));
    const own = folderOf(program, rules);
    const ownIsFree = own && !takenBy(own, others);
    const remover = fileOf(program.remove);
    // 原神 is removed by launcher.exe --uninstall_game=…: it is a guest there, nothing hangs on it.
    const isGuest = remover && !UNINSTALLER.test(remover) && !/msiexec/iu.test(remover);
    const games = own && !isGuest ? others.filter((other) => ((other.remove && inside(other.remove, own)) || (other.folder && inside(other.folder, own)))).map((other) => other.name) : [];
    const found = new Map();
    const shared = new Map();
    const add = (target, why) => {
      const full = path.resolve(target);
      if (rules.isProtected(full) || !isFolder(full)) return;
      const other = takenBy(full, others);
      if (other) { shared.set(full, other); return; }
      if (!found.has(full.toLowerCase())) found.set(full.toLowerCase(), { data: rules.isData(full), path: full, why });
    };
    if (ownIsFree) {
      add(own, 'installed');
      // D:\游戏\白银之城\SilverPalaceLauncherCN: the folder above carries the game's name, so it is all of it.
      const above = path.dirname(own);
      if (coreNames([path.basename(above)]).some((core) => coreNames([program.name, path.basename(own)]).some((name) => plain(name) === plain(core)))) add(above, 'installed');
    }
    // A folder shared with others (miHoYo Launcher) lends its name to nobody.
    const named = await byName([program.name, ownIsFree ? path.basename(own) : '']);
    named.filter((target) => !own || !inside(target, own)).forEach((target) => add(target, 'name'));
    if (ownIsFree && (LAUNCHER.test(`${program.name} ${path.basename(own)} ${fileOf(program.icon)}`) || hasLauncherInside(own))) {
      const settingsIn = [own, ...[...found.values()].filter((entry) => entry.data).map((entry) => entry.path)];
      settingsIn.flatMap((folder) => foldersInSettings(folder))
        .filter((target) => !NEVER_FROM_SETTINGS.test(path.basename(target)) && !rules.isPersonal(target) && !rules.isData(target) && hasProgramInside(target) && !isSourceFolder(target))
        .forEach((target) => add(target, 'settings'));
    }
    // The outermost ones only.
    const entries = [...found.values()].filter((entry, _index, all) => !all.some((other) => other !== entry && inside(entry.path, other.path)));
    return { folders: (await sized(entries.slice(0, 12))).filter(worthTelling), games: [...new Set(games)], shared: [...shared].map(([folder, name]) => ({ name, path: folder })) };
  }

  /** What is still there of folders seen before, and (without a record) of folders with that name. */
  async function left(record, name) {
    const known = (record?.folders ?? []).filter((entry) => isFolder(entry.path) && !rules.isProtected(entry.path));
    if (record) return (await sized(known.map(({ data, path: target, why }) => ({ data, path: target, why })))).filter(worthTelling);
    const named = await byName([name]);
    const outer = named.filter((target) => !named.some((other) => other !== target && inside(target, other)));
    return (await sized(outer.slice(0, 12).map((target) => ({ data: rules.isData(target), path: target, why: 'name' })))).filter(worthTelling);
  }

  return { folderOf: (program) => folderOf(program, rules), left, look, mayRemove: (target, others) => !rules.isProtected(target) && isFolder(target) && !takenBy(target, others) };
}

module.exports = { coreNames, createFolderRules, createProgramBelongings, exactNamePattern, fileOf, folderOf, foldersInSettings };
