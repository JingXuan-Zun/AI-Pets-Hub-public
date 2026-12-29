// 12-25 (user): "电脑的控制应该不止这些": what starts with Windows, removing and installing programs.
// PowerShell and winget are faked; nothing is removed or installed here.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PROGRAM_MANAGE_CAPABILITIES } from '../src/platform-capabilities/programManageCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';

const require = createRequire(import.meta.url);
const { createProgramManageService, parseUninstall, parseWingetTable } = require('../electron/computerControl/programManageService.cjs');

assert.deepEqual(parseUninstall('"C:\\Program Files\\A b\\unins000.exe" /SILENT'), { args: '/SILENT', file: 'C:\\Program Files\\A b\\unins000.exe' });
assert.deepEqual(parseUninstall('C:\\Program Files\\A b\\uninstall.exe --force'), { args: '--force', file: 'C:\\Program Files\\A b\\uninstall.exe' });
assert.deepEqual(parseUninstall('MsiExec.exe /I{12345678-1234-1234-1234-123456789ABC}'), { args: '/x {12345678-1234-1234-1234-123456789ABC}', file: 'msiexec.exe' }, '/I would repair it');
assert.equal(parseUninstall('rundll32 something'), null);

const TABLE = 'Name                       Id                         Version    Match\r\n---------------------------------------------\r\nVLC media player           VideoLAN.VLC               3.0.24     Moniker: vlc\r\n企业微信        Tencent.WeCom          5.0.16.6016   Tag: 微信\r\nMicrosoft .NET Runtime 8.0 Microsoft.DotNet.Runtime.8 8.0.11 \r\n';
assert.deepEqual(parseWingetTable(TABLE), [
  { id: 'VideoLAN.VLC', name: 'VLC media player', version: '3.0.24' }, { id: 'Tencent.WeCom', name: '企业微信', version: '5.0.16.6016' }, { id: 'Microsoft.DotNet.Runtime.8', name: 'Microsoft .NET Runtime 8.0', version: '8.0.11' },
]);

let startup = [
  { admin: false, approved: 'HKCU:\\A', command: 'qq', kind: 'run', name: 'QQNT', on: true }, { admin: true, approved: 'HKLM:\\A', command: 'x', kind: 'run', name: 'Ghub', on: true },
  { admin: false, approved: 'HKCU:\\A', command: 'c', kind: 'run', name: 'ctfmon', on: true }, { admin: false, approved: 'HKCU:\\A', command: 's', kind: 'run', name: 'Steam', on: false },
];
const programs = [
  { id: '1', kind: 'program', mb: 100, name: 'VLC media player', publisher: 'VideoLAN', remove: '"C:\\v\\uninstall.exe"', version: '3' }, { id: '2', kind: 'program', mb: 1, name: 'QQ', publisher: '腾讯', remove: 'x.exe', version: '9' },
  { id: '3', kind: 'program', mb: 1, name: 'QQ音乐', publisher: '腾讯', remove: 'y.exe', version: '20' }, { id: '4', kind: 'program', mb: 1, name: 'AI Pets Hub 0.5.5', publisher: '', remove: 'z.exe', version: '0.5.5' }, { id: 'Store_1', kind: 'store', mb: 0, name: '画图', publisher: 'Microsoft', remove: '', version: '1' },
];
const scripts: string[] = [];
const wingetCalls: string[][] = [];
let wingetCode = 0;
// Where programs lie on the disk has its own test (computer-uninstall-smoke.ts).
const belongings = { folderOf: () => '', left: async () => [], look: async () => ({ folders: [], games: [], shared: [] }), mayRemove: () => false };
const service = createProgramManageService({ belongings, dryRun: false, ownNames: ['AI Pets Hub'], platform: 'win32',
  runScript: async (script: string) => {
    scripts.push(script);
    if (/-Name '(\w+)' -Type Binary/u.test(script)) { const [, name] = /-Name '(\w+)' -Type Binary/u.exec(script)!; startup = startup.map((item) => (item.name === name ? { ...item, on: /@\(2, 0/u.test(script) } : item)); }
    return JSON.stringify({ items: startup, programs });
  },
  winget: async (args: string[]) => { wingetCalls.push(args); return { code: args[0] === 'search' ? 0 : wingetCode, killed: false, stdout: TABLE }; },
});
assert.deepEqual(await service({ action: 'startup_set', name: 'qq', on: false }), { ok: true, used: 'QQNT' });
assert.equal(startup[0].on, false);
assert.match(scripts.at(-2)!, /@\(3, 0, 0, 0\)/u, 'the mark the task manager makes too, the entry itself stays');
assert.equal((await service({ action: 'startup_set', name: 'Ghub', on: false })).error, 'admin');
assert.equal((await service({ action: 'startup_set', name: 'ctfmon', on: false })).error, 'needed', 'typing Chinese needs it');
assert.equal((await service({ action: 'startup_set', name: 'Steam', on: false })).already, true);
assert.equal((await service({ action: 'startup_set', name: 'nothere', on: false })).error, 'not-found');
assert.deepEqual((await service({ action: 'find', name: 'QQ' })).found.map((program: { name: string }) => program.name), ['QQ'], 'the exact name, not QQ音乐');
assert.equal((await service({ action: 'find', name: 'AI Pets Hub' })).own, true);
scripts.length = 0;
assert.equal((await service({ action: 'uninstall', name: 'VLC' })).error, 'not-found', 'only by its full name, as found');
assert.equal((await service({ action: 'uninstall', name: 'AI Pets Hub 0.5.5' })).ok, false, 'never herself');
assert.ok(!scripts.some((script) => /Start-Process/u.test(script)));
assert.equal((await service({ action: 'uninstall', name: 'VLC media player' })).gone, false, 'started, not finished');
assert.match(scripts.at(-1)!, /Start-Process -FilePath 'C:\\v\\uninstall\.exe'/u);
assert.equal((await service({ action: 'uninstall', name: '画图' })).gone, true);
wingetCalls.length = 0;
for (const id of ['x & calc', '--id', 'vlc', '']) assert.equal((await service({ action: 'install', id })).ok, false, id);
assert.equal(wingetCalls.length, 0);
wingetCode = 2316632107;
assert.match((await service({ action: 'install', id: 'VideoLAN.VLC' })).error, /已经装了/u);
assert.ok(wingetCalls[0].includes('--exact') && wingetCalls[0].includes('winget'));
wingetCode = 0;

// --- her side: a card names what was found, a no does nothing
(globalThis as Record<string, unknown>).window = { desktopPetShell: { computerControl: ({ kind, ...request }: { kind: string }) => (kind === 'programs' ? service(request) : Promise.resolve({ ok: true })) } };
const tool = PROGRAM_MANAGE_CAPABILITIES[0];
const cards: { detail: string; irreversible?: boolean; title: string }[] = [];
const context = (yes: boolean) => ({ requestApproval: async (card: typeof cards[number]) => { cards.push(card); return yes; } }) as never;
scripts.length = 0;
assert.equal((await tool.run(context(false), { action: 'uninstall', name: 'vlc' })).ok, false);
assert.ok(!scripts.some((script) => /Start-Process/u.test(script)));
assert.equal(cards[0].title, '卸载「VLC media player」');
assert.match((await tool.run(context(true), { action: 'uninstall', name: 'vlc' })).text, /还没有卸载完/u);
wingetCalls.length = 0;
await tool.run(context(false), { action: 'install', id: 'VideoLAN.VLC' });
assert.deepEqual(wingetCalls.map((args) => args[0]), ['search'], 'a no installs nothing');
assert.match((await tool.run(context(true), { action: 'install', id: 'VideoLAN.VLC' })).text, /装好了/u);
assert.ok(cards.every((card) => card.irreversible), '"今天都允许" does not cover these');
assert.match((await tool.run(context(true), { action: 'install', id: 'Not.Listed' })).text, /没有查到/u);
assert.equal((await tool.run({} as never, { action: 'uninstall', name: 'vlc' })).ok, false, 'nobody to ask: not done');
assert.ok(listPlatformCapabilities().some((item) => item.id === 'programs.manage'));
console.log('computer programs smoke ok');
