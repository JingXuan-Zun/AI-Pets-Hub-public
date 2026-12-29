// 12-28: a program's name the way speech recognition wrote it. Well-known ones the model puts right by itself;
// the rest are settled by the names of the programs on this computer.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { namesBySound, oneNameBySound, openableByName } from '../src/agent/appNameBySound';
import { desktopPetShellRuntime } from '../src/desktopShellRuntime';
import { executeLoopAction } from '../src/agent/loop/loopExecutor';

const require = createRequire(import.meta.url);
const { createInstalledAppIndex } = require('../electron/appLauncher/installedAppIndex.cjs');
const { isUninstaller, scoreIndexedAppMatch } = require('../electron/appLauncher/appSearchMatching.cjs');
const { createLocalAppLauncher } = require('../electron/appLauncher/localAppLauncher.cjs');
const NAMES = ['微信', '卸载微信', '灾厄浩劫', '黑神话：悟空', '绘世启动器.exe - 快捷方式', '米哈游启动器', 'UU加速器', 'UU远程', '百度网盘', '卸载百度网盘', '爱思助手7.0', '棕色尘埃2 (GPG)', '必剪', '看图王', '看图王 - 2345', 'Blender', '搜狗输入法 16.4.0正式版', '皮肤盒子', '皮肤下载', '夸克', 'Wallpaper Engine：壁纸引擎', '腾讯会议'];

// --- one that must be meant
for (const [heard, meant] of [['灾饿浩劫', '灾厄浩劫'], ['黑神话无空', '黑神话：悟空'], ['绘室启动器', '绘世启动器.exe - 快捷方式'], ['悠悠加速器', 'UU加速器'], ['优优远程', 'UU远程'], ['棕色城埃二', '棕色尘埃2 (GPG)'], ['必减', '必剪'], ['爱斯助手', '爱思助手7.0'], ['威信', '微信'], ['百度往盘', '百度网盘'], ['腾训会议', '腾讯会议']]) assert.equal(oneNameBySound(heard, NAMES), meant, heard);
// --- never an uninstaller, nothing that only shares a sound or two
assert.deepEqual(namesBySound('卸载威信', NAMES), []);
for (const heard of ['网易云音乐', '剪映', '微博', '信', 'steam', '']) assert.equal(oneNameBySound(heard, NAMES), null, heard);
// --- a part of a name is a hint, not a yes
assert.deepEqual(namesBySound('灾饿', NAMES), [{ name: '灾厄浩劫', sure: false }]);
assert.deepEqual(namesBySound('皮夫', NAMES).map((found) => found.name), ['皮肤盒子', '皮肤下载']);
assert.equal(oneNameBySound('皮夫', NAMES), null);
assert.equal(namesBySound('壁纸饮擎', NAMES)[0].name, 'Wallpaper Engine：壁纸引擎');

// --- a program is not another one of the same maker, nor one whose name is inside the asked one
const score = (name: string, asked: string, aliases: string[] = []) => scoreIndexedAppMatch({ aliases, name }, asked);
for (const [name, asked] of [['QQ', 'QQ音乐'], ['微信', '微信读书'], ['Steam', 'Steam Deck工具'], ['Word', 'WordPress']]) assert.equal(score(name, asked), 0, asked);
for (const [name, asked] of [['微信', '微信电脑版'], ['Steam', 'Steam 客户端'], ['Word', 'Microsoft Word'], ['Photoshop', 'Adobe Photoshop 2026'], ['原神', '原神启动器'], ['记事本', '记事本软件'], ['Chrome', 'Google Chrome 浏览器']]) assert.equal(score(name, asked), 44, asked);
assert.equal(score('Adobe Photoshop 2026', 'photoshop'), 72);

// --- "open X" never finds what removes X (12-28: "打开Steam" started its uninstall.exe)
for (const entry of [{ name: '英雄联盟卸载', path: 'D:\\英雄联盟卸载.lnk' }, { name: 'Steam', path: 'C:\\Steam\\uninstall.exe' }, { name: 'Uninstall Foo', path: 'C:\\a.lnk' }, { name: 'QQ', path: 'C:\\QQUninst.exe' }, { name: 'MSYS2', path: 'C:\\unins000.exe' }]) {
  assert.equal(isUninstaller(entry), true, entry.name);
  assert.equal(scoreIndexedAppMatch({ aliases: [], ...entry }, entry.name), 0);
}
for (const entry of [{ name: 'HiBit Uninstaller', path: 'C:\\HiBitUninstaller.exe' }, { name: 'Steam', path: 'C:\\Steam\\Steam.exe' }, { name: '微信', path: '' }]) assert.equal(isUninstaller(entry), false, entry.name);
const folder = mkdtempSync(path.join(tmpdir(), 'pet-apps-'));
for (const file of ['uninstall.exe', 'Steam.exe', 'unins000.exe']) writeFileSync(path.join(folder, file), '');
const only = mkdtempSync(path.join(tmpdir(), 'pet-apps-'));
writeFileSync(path.join(only, 'uninstall.exe'), '');
const index = createInstalledAppIndex({ logMessage: () => undefined, runPowerShellScript: async () => JSON.stringify([
  { DisplayIcon: path.join(folder, 'uninstall.exe'), DisplayName: 'Steam', InstallLocation: folder },
  { DisplayIcon: path.join(only, 'uninstall.exe'), DisplayName: 'MSYS2', InstallLocation: only },
]) });
const registry = process.platform === 'win32' ? await index.createInstalledProgramRegistryEntries() : [];
if (process.platform === 'win32') assert.deepEqual(registry.map((entry: { name: string; path: string }) => [entry.name, path.basename(entry.path)]), [['Steam', 'Steam.exe']], 'the program itself, or nothing');
rmSync(folder, { recursive: true });
rmSync(only, { recursive: true });

// --- the launcher: only looking opens nothing, and nothing found comes with the names
const opened: string[] = [];
const apps = NAMES.map((name) => ({ name, path: `C:\\${name}`, type: 'exe' }));
const launcher = createLocalAppLauncher({
  createLaunchVerification: async () => ({ ok: true }), focusExistingAppWindow: async () => ({ ok: false }), launchPackagedApp: async () => '', listApps: async () => apps, logMessage: () => undefined,
  searchLocalApps: async (query: string) => apps.filter((app) => app.name.includes(query)), searchRememberedApps: () => [], shellApi: { openPath: async (path: string) => { opened.push(path); return ''; } },
});
let look = await launcher.launchLocalApp({ lookOnly: true, query: '夸克' });
assert.deepEqual([look.ok, look.action, look.app.name, look.names, opened.length], [true, 'looked', '夸克', undefined, 0]);
look = await launcher.launchLocalApp({ lookOnly: true, query: '灾饿浩劫' });
assert.deepEqual([look.ok, look.names.length, opened.length], [false, NAMES.length - 2, 0]);

// --- the step in a task: opened by sound and said so; several or none: said at once, without the long wait for a window
const asked: object[] = [];
let windows: object[] = [];
(globalThis as { window?: unknown }).window = { desktopPetShell: {}, setTimeout };
const runtime = desktopPetShellRuntime as unknown as Record<string, unknown>;
runtime.launchLocalApp = async (request: { lookOnly?: boolean; query: string }) => {
  asked.push(request);
  const found = NAMES.filter((name) => name === request.query);
  if (found.length && !request.lookOnly) windows = [{ hwnd: 7, title: found[0] }];
  return found.length ? { action: request.lookOnly ? 'looked' : 'launched', app: { name: found[0] }, matches: found.map((name) => ({ name })), ok: true, status: 'launched-new-process' } : { action: 'failed', error: 'No matching app', matches: [], names: NAMES, ok: false, status: 'not-found' };
};
runtime.listCaptureSources = async () => (windows.length ? [{ bounds: { height: 400, width: 600, x: 0, y: 0 }, id: 'window:7:0' }] : []);
runtime.listRunningApps = async () => ({ apps: windows });
runtime.getActiveWindowInfo = async () => ({ ok: false });
const launch = async (name: string) => { const started = Date.now(); const outcome = await executeLoopAction({ action: 'launch_app', name }, { elements: [], focus: null, windows: [] } as never); return { ...outcome, ms: Date.now() - started }; };
let outcome = await launch('灾饿浩劫');
assert.equal(outcome.ok, true);
assert.match(outcome.detail, /^没有叫「灾饿浩劫」的，按读音打开的是「灾厄浩劫」。已启动，窗口「灾厄浩劫」出现。$/u);
windows = [];
outcome = await launch('皮夫');
assert.match(outcome.detail, /没有叫「皮夫」的。读音相近的有「皮肤盒子」、「皮肤下载」。下一步/u);
assert.ok(!outcome.ok && outcome.ms < 3000, `told at once, took ${outcome.ms} ms`);
outcome = await launch('网易云音乐');
assert.match(outcome.detail, /没有叫「网易云音乐」的软件，读音相近的也没有。下一步.*不要去翻文件夹/u);
outcome = await launch('微信读书');
assert.match(outcome.detail, /也没有（装着「微信」，是另一个软件）/u);
assert.ok(!outcome.ok && outcome.ms < 3000);

// --- "is it installed": off the list of Windows, but it can be opened
assert.deepEqual(await openableByName('灾饿'), ['灾厄浩劫']);
assert.deepEqual(await openableByName('夸克'), ['夸克']);
assert.deepEqual(await openableByName('网易云音乐'), []);
assert.ok(asked.filter((request) => !(request as { lookOnly?: boolean }).lookOnly).length === 5, 'looking opened nothing');
console.log('app name by sound smoke ok');
process.exit(0);
