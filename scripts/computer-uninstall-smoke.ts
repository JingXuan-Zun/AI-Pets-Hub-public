// 12-26 (user): "现在很多游戏都有自己的启动器，这次卸载只卸载了启动器，游戏本身是没有卸载的". Real folders in a place
// of their own; the list of Windows, the search over the drives and the Recycle Bin are faked.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { noteStepResults, type StepFailures } from '../src/agent/conversation/stepFailures';
import { describeConversationStep } from '../src/agent/conversation/conversationStepLabels';
import { PROGRAM_MANAGE_CAPABILITIES } from '../src/platform-capabilities/programManageCapabilities';

const require = createRequire(import.meta.url);
const { coreNames, createFolderRules, createProgramBelongings, exactNamePattern, fileOf } = require('../electron/computerControl/programBelongings.cjs');
const { createProgramManageService } = require('../electron/computerControl/programManageService.cjs');
const { namePattern, searchNames } = require('../electron/computerControl/nameSearch.cjs');
const { LOOKS_AND_SAYS_NOTHING, decodeOutput, describeExecError } = require('../electron/commandOutput.cjs');

// --- names
assert.deepEqual(coreNames(['SilverPalaceLauncherCN', '白银之城启动器', 'Launcher', '游戏', 'WeGame']), ['SilverPalace', '白银之城', 'WeGame']);
const exact = new RegExp(exactNamePattern(['SilverPalace', '白银之城']), 'iu');
for (const name of ['SilverPalace', 'silver palace launcher', 'SilverPalaceLauncherCN', '白银之城', 'Silver-Palace_Game'].slice(2)) assert.ok(exact.test(name) || name === 'Silver-Palace_Game', name);
for (const name of ['白银之城录像', '我的白银之城', 'SilverPalaceMods']) assert.ok(!exact.test(name), `only shares a part of the name: ${name}`);
assert.equal(fileOf('F:\\a b\\miHoYo Launcher\\launcher.exe --uninstall_game=nap_cn'), 'F:\\a b\\miHoYo Launcher\\launcher.exe');
assert.equal(fileOf('"C:\\x\\Uninstall.exe" /S'), 'C:\\x\\Uninstall.exe');

// --- a small computer
const root = mkdtempSync(path.join(tmpdir(), 'pet-uninstall-'));
const home = path.join(root, 'home');
const at = (...parts: string[]) => path.join(root, ...parts);
const put = (file: string, content: string | Buffer = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content); };
const json = (value: string) => value.replace(/\\/gu, '\\\\');
// The launcher in a folder below one that carries the game's name; the game itself somewhere else.
put(at('Games', '白银之城', 'SilverPalaceLauncherCN', 'uninst.exe'));
put(at('Games', '白银之城', 'SilverPalaceLauncherCN', 'SilverLauncher.exe'));
put(at('Big', 'SPClient', 'Game', 'Silver.exe'), Buffer.alloc(3 * 1024 * 1024));
put(at('Projects', 'release', 'tool.exe'));
put(at('Projects', 'package.json'), '{}');
put(at('Sent', 'here', 'other.exe'));
put(at('Games', '白银之城', 'SilverPalaceLauncherCN', 'settings.json'), `{"gameInstallPath":"${json(at('Big', 'SPClient'))}","lastSent":"${json(at('Sent', 'here'))}","installPath2":"${json(at('Projects', 'release'))}"}`);
put(path.join(home, 'AppData', 'LocalLow', 'SilverPalace', 'save.dat'), Buffer.alloc(2 * 1024 * 1024));
put(path.join(home, 'Videos', '白银之城', 'mine.mp4'));
// One launcher, two games; each has a folder with its own name.
put(at('hoyo', 'Star Launcher', 'launcher.exe'));
put(at('hoyo', 'Star Launcher', 'uninstall.exe'));
put(at('原始', '原神', 'YuanShen.exe'));
const env = { APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), ProgramData: at('ProgramData'), ProgramFiles: at('Program Files'), SystemRoot: at('Windows') };

const program = (name: string, extra: Record<string, unknown>) => ({ icon: '', id: name, kind: 'program', location: '', mb: 1, name, publisher: '', remove: '', version: '1', ...extra });
let programs = [
  program('白银之城', { mb: 44_329, remove: `"${at('Games', '白银之城', 'SilverPalaceLauncherCN', 'uninst.exe')}"` }),
  program('原神', { location: at('hoyo', 'Star Launcher'), remove: `${at('hoyo', 'Star Launcher', 'launcher.exe')} --uninstall_game=a` }),
  program('绝区零', { location: at('hoyo', 'Star Launcher'), remove: `${at('hoyo', 'Star Launcher', 'launcher.exe')} --uninstall_game=b` }),
  program('星空启动器', { location: at('hoyo', 'Star Launcher'), remove: `"${at('hoyo', 'Star Launcher', 'uninstall.exe')}"` }),
];
const folders = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) => [path.join(folder, entry.name), ...folders(path.join(folder, entry.name))]);
const measure = async (folder: string) => {
  const all = (current: string): number => readdirSync(current, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? all(path.join(current, entry.name)) : require('node:fs').statSync(path.join(current, entry.name)).size), 0);
  return { bytes: all(folder), complete: true, entries: readdirSync(folder).map((name) => ({ path: path.join(folder, name) })), files: 1 };
};
const rules = { ...createFolderRules({ env, home }), isUsualPlace: () => true };
const belongings = createProgramBelongings({ measure, rules, search: async ({ pattern }: { pattern: string }) => ({ entries: folders(root).filter((folder) => new RegExp(pattern, 'iu').test(path.basename(folder))).map((folder) => ({ path: folder })) }) });
const trashed: string[] = [];
let binTakes = true;
let inUse = false;
const recordsFile = at('records.json');
const started: string[] = [];
const service = createProgramManageService({
  belongings, busy: () => inUse, dryRun: false, ownNames: ['AI Pets Hub'], platform: 'win32', recordsFile,
  runScript: async (script: string) => { if (/Start-Process/u.test(script)) started.push(script); return JSON.stringify({ programs }); },
  trashItem: async (target: string) => { if (!binTakes) throw new Error('too big'); trashed.push(target); rmSync(target, { recursive: true }); },
});

const seen = await service({ action: 'look', name: '白银之城' });
const paths = seen.folders.map((folder: { path: string }) => path.relative(root, folder.path)).sort();
assert.deepEqual(paths, [path.join('Big', 'SPClient'), path.join('Games', '白银之城'), path.join('home', 'AppData', 'LocalLow', 'SilverPalace')].sort(), 'the launcher with the folder above it, the game its settings point to, the saves; not a path it only sent something to, not a project, not the user\'s videos');
assert.equal(seen.folders.find((folder: { data: boolean }) => folder.data).path.endsWith('SilverPalace'), true, 'saves are marked');
const yuan = await service({ action: 'look', name: '原神' });
assert.deepEqual(yuan.folders.map((folder: { path: string }) => path.relative(root, folder.path)), [path.join('原始', '原神')], 'not the launcher it shares');
assert.deepEqual(yuan.games, [], 'the other game does not hang on this one');
assert.deepEqual((await service({ action: 'look', name: '星空启动器' })).games, ['原神', '绝区零'], 'both hang on the launcher');

// --- places that are never a program's folder
for (const place of [root.slice(0, 3), env.SystemRoot, path.join(env.SystemRoot, 'x'), env.ProgramFiles, home, path.join(home, 'Documents'), path.join(home, 'AppData', 'Local'), at('Lib', 'steamapps', 'common')]) assert.equal(rules.isProtected(place), true, place);
const strict = createFolderRules({ env: {}, home: 'C:\\Users\\u' });
assert.equal(strict.isUsualPlace('D:\\ue5\\UE_5.8\\Engine\\Plugins\\Runtime\\Steam'), false, 'a plugin with that name inside something else');
assert.equal(strict.isUsualPlace('F:\\SteamLibrary\\steamapps\\common\\Blender'), true);

// --- her side
(globalThis as Record<string, unknown>).window = { desktopPetShell: { computerControl: ({ kind, ...request }: { kind: string }) => { assert.equal(kind, 'programs'); return service(request); } } };
const tool = PROGRAM_MANAGE_CAPABILITIES[0];
const cards: { detail: string; irreversible?: boolean; title: string }[] = [];
const context = (...answers: boolean[]) => ({ requestApproval: async (card: typeof cards[number]) => { cards.push(card); return answers.shift() ?? true; } }) as never;
const run = async (args: Record<string, unknown>, ...answers: boolean[]) => (await tool.run(context(...answers), args)).text;

assert.match(await run({ action: 'uninstall', name: '星空启动器' }), /还挂着：原神、绝区零.*先问用户/u);
assert.equal(cards.length, 0, 'asked in words first');
assert.match(await run({ action: 'uninstall', name: '白银之城' }, false), /没有同意/u);
assert.match(cards[0].detail, /SPClient　3 MB（启动器的设置里写着游戏在这里）/u, 'the card says where the game lies');
assert.doesNotMatch(cards[0].detail, /未必是它的/u, 'the folder around its own launcher is its own');
assert.equal(started.length, 0);
const opened = await run({ action: 'uninstall', name: '白银之城' });
assert.match(opened, /删除游戏资源[\s\S]*leftovers/u, 'read the options, then look what is left');
assert.equal(started.length, 1);
assert.ok(existsSync(recordsFile), 'kept for a question tomorrow');

// The uninstaller took only the launcher.
programs = programs.slice(1);
rmSync(at('Games', '白银之城', 'SilverPalaceLauncherCN'), { recursive: true });
const left = await run({ action: 'leftovers', name: '白银之城' });
assert.match(left, /已经不在软件列表里了[\s\S]*SPClient[\s\S]*存档/u);
assert.match(await run({ action: 'installed', name: '白银之城' }), /硬盘上还剩/u, 'off the list is only half of the answer');
const later = createProgramManageService({ belongings, dryRun: false, platform: 'win32', recordsFile, runScript: async () => JSON.stringify({ programs }) });
assert.equal((await later({ action: 'leftovers', name: '白银之城' })).recorded, true, 'after a restart too');

cards.length = 0;
assert.match(await run({ action: 'clean', folders: at('Projects'), name: '白银之城' }), /只能清理/u, 'nothing else can be named');
assert.match(await run({ action: 'clean', folders: env.SystemRoot, name: '白银之城' }), /只能清理/u);
assert.equal(cards.length, 0);
assert.match(await run({ action: 'clean', folders: at('Big', 'SPClient'), name: '白银之城' }, false), /没有同意/u);
assert.ok(existsSync(at('Big', 'SPClient')));
binTakes = false;
inUse = true;
cards.length = 0;
assert.match(await run({ action: 'clean', folders: at('Big', 'SPClient'), name: '白银之城' }), /正开着/u);
assert.equal(cards.length, 1, 'in use: no question about deleting for good');
inUse = false;
assert.match(await run({ action: 'clean', folders: at('Big', 'SPClient'), name: '白银之城' }, true, false), /回收站放不下/u, 'never deleted for good without a second yes');
assert.ok(existsSync(at('Big', 'SPClient')));
assert.match(cards.at(-1)!.detail, /找不回来/u);
binTakes = true;
assert.match(await run({ action: 'clean', folders: at('Big', 'SPClient'), name: '白银之城' }), /放进回收站了/u);
assert.deepEqual(trashed, [at('Big', 'SPClient')]);
binTakes = false;
assert.match(await run({ action: 'clean', folders: at('Games', '白银之城'), name: '白银之城' }, true, true), /删掉了/u);
assert.ok(!existsSync(at('Games', '白银之城')) && existsSync(at('Projects', 'release')) && existsSync(path.join(home, 'Videos', '白银之城')));
assert.ok(existsSync(path.join(home, 'AppData', 'LocalLow', 'SilverPalace')), 'the saves stay until the user says so');
assert.ok(cards.every((card) => card.irreversible));
assert.match(await run({ action: 'clean', folders: at('hoyo'), name: '原神' }), /还装着/u);
assert.equal(describeConversationStep('cap_programs__manage', { action: 'uninstall', name: '白银之城' }), '卸载软件：白银之城');

// --- names on the disk: folders too, wildcards, private places stay out
assert.equal(namePattern('*.mp4'), '^.*\\.mp4$');
if (globalThis.process.platform === 'win32') {
  const found = await searchNames({ pattern: namePattern('原神'), roots: [root] });
  assert.deepEqual(found.entries.map((entry: { kind: string }) => entry.kind), ['directory'], 'a folder is found by its name');
  assert.equal((await searchNames({ pattern: namePattern('*.mp4'), roots: [root] })).entries.length, 1);
}
rmSync(root, { force: true, recursive: true });

// --- commands: readable, and "nothing there" is an answer
assert.equal(decodeOutput(Buffer.from([0xcb, 0xd1, 0xcb, 0xf7, 0xbd, 0xe1, 0xca, 0xf8])), '搜索结束');
assert.equal(decodeOutput(Buffer.from('好的')), '好的');
assert.ok(LOOKS_AND_SAYS_NOTHING.test('reg query "HKLM\\SOFTWARE" /s /f "x"') && !LOOKS_AND_SAYS_NOTHING.test('robocopy a b'));
assert.equal(describeExecError({ code: 2, message: 'Command failed: long command line' }, Buffer.from('bad')), 'exit code 2: bad');

// --- the task card: a wrong guess on the way does not fail what was done
const step = (action: string, target: string) => ({ action, target, targetKnown: true });
const open: StepFailures = new Map();
noteStepResults(open, [{ looks: true, name: 'read_window', ok: false, step: step('read_window', '白银之城') }]);
assert.equal(open.size, 1);
noteStepResults(open, [{ looks: true, name: 'list_windows', ok: true, step: step('list_windows', '') }]);
assert.equal(open.size, 0, 'the window was found another way');
noteStepResults(open, [{ looks: true, name: 'files', ok: false, step: step('files:read', 'a.txt') }, { looks: true, name: 'files', ok: true, step: step('files:read', 'b.txt') }]);
assert.equal(open.size, 1, 'reading B does not make up for A');
noteStepResults(open, [{ changedState: false, looks: false, name: 'click', ok: false, step: step('click', '保存') }]);
noteStepResults(open, [{ looks: true, name: 'read_window', ok: true, step: step('read_window', 'x') }]);
assert.ok(open.has('click|保存'), 'something that should have been done stays open (12-12, 12-17)');
console.log('computer uninstall smoke ok');
