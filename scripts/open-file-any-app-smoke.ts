// Audit 12-01 item 3: open a file with any installed program (not only Notepad), and one list of
// Chinese app names for launching, finding windows and checking results.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { windowWordsFor } from '../src/agent/conversation/conversationGoalCheck';

const require = createRequire(import.meta.url);
const { createKnownFoldersService, resolveProgramExe } = require('../electron/knownFoldersIpcHandlers.cjs');
const { resolveWindowQueryAliases } = require('../electron/appLauncher/windowsAppChineseAliases.cjs');

// One list: the result check now knows every app the launcher knows.
for (const name of ['记事本', '截图工具', '录音机', '相机', '应用商店']) {
  assert.ok(windowWordsFor(name).length > 0, `goal check knows ${name}`);
  assert.deepEqual(windowWordsFor(name), resolveWindowQueryAliases(name), `same words both sides: ${name}`);
}
assert.deepEqual(windowWordsFor('不存在的软件'), []);

// A program found by name (as launch_app finds it); shortcuts are followed; store apps are not used.
const exe = process.execPath; // an .exe that surely exists
const fakeShell = { readShortcutLink: () => ({ target: exe }), openPath: async () => '' };
assert.equal(await resolveProgramExe('WPS', async () => [{ path: exe }], fakeShell), exe);
assert.equal(await resolveProgramExe('VS Code', async () => [{ path: 'C:\\Users\\x\\Desktop\\Code.lnk' }], fakeShell), exe);
assert.equal(await resolveProgramExe('相机', async () => [{ path: 'Microsoft.WindowsCamera_8wekyb3d8bbwe!App' }], fakeShell), null);
assert.equal(await resolveProgramExe('没有', async () => [], fakeShell), null);

// open_file with app: started with the file; Notepad still works without looking anything up.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-file-'));
const doc = path.join(dir, 'a.txt');
fs.writeFileSync(doc, 'x');
const service = createKnownFoldersService({ app: { getPath: () => dir, isPackaged: false }, findApp: async () => [{ path: exe }], projectRoot: dir });
const started: Array<[string, string[]]> = [];
const spawnProcess = (command: string, args: string[]) => { started.push([command, args]); return { unref() {} }; };
const viaWps = await service.openFile(fakeShell, doc, 'WPS', spawnProcess);
assert.equal(viaWps.ok, true);
assert.deepEqual(started.at(-1), [exe, [doc]]);
const viaNotepad = await service.openFile(fakeShell, doc, '记事本', spawnProcess);
assert.equal(viaNotepad.app, 'notepad');
const noSuchApp = createKnownFoldersService({ app: { getPath: () => dir, isPackaged: false }, findApp: async () => [], projectRoot: dir });
await assert.rejects(noSuchApp.openFile(fakeShell, doc, '不存在的软件', spawnProcess), /没找到能打开文件的程序/u);
fs.rmSync(dir, { force: true, recursive: true });

console.log('open file with any app smoke ok');
