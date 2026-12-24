// 12-25 (user): "电脑的控制应该不止这些". Windows, clipboard, screenshots kept as files, how the computer is
// doing, Windows-key combinations and held keys. Nothing real happens here.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planKeyPress } from '../src/agent/conversation/desktop/keyPressPlan';
import { conversationWindowArrangeTool, WINDOW_ARRANGE_ACTIONS } from '../src/agent/conversation/conversationWindowArrangeTool';
import { describeConversationStep } from '../src/agent/conversation/conversationStepLabels';
import { CLIPBOARD_CAPABILITIES } from '../src/platform-capabilities/clipboardCapabilities';
import { describeComputerStatus } from '../src/platform-capabilities/computerStatusCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';

const require = createRequire(import.meta.url);
const { createWindowArrangeService } = require('../electron/computerControl/windowArrangeService.cjs');
const { createClipboardService } = require('../electron/computerControl/clipboardService.cjs');
const { createPictureFileService } = require('../electron/computerControl/pictureFileService.cjs');
const { createComputerStatusService } = require('../electron/computerControl/computerStatusService.cjs');
const { createHoldKeysScript } = require('../electron/desktopInputHoldKeysScript.cjs');

// --- keys
assert.deepEqual(planKeyPress('^c'), { keys: '^c', kind: 'send' }, 'SendKeys stays as it was');
assert.deepEqual(planKeyPress('+a'), { keys: '+a', kind: 'send' });
assert.deepEqual(planKeyPress('5+3'), { keys: '5+3', kind: 'send' }, 'a sum, not a combination');
assert.deepEqual(planKeyPress('37*48='), { keys: '37*48=', kind: 'send' });
assert.deepEqual(planKeyPress('ctrl+shift+esc'), { keys: '^+{ESC}', kind: 'send' });
assert.deepEqual(planKeyPress('Alt+F4'), { keys: '%{F4}', kind: 'send' }, 'the rule about closing sees it');
assert.deepEqual(planKeyPress('delete'), { keys: '{DELETE}', kind: 'send' });
assert.deepEqual(planKeyPress('回车'), { keys: '{ENTER}', kind: 'send' });
for (const keys of ['win+d', 'Win + Shift + S', 'win+ctrl+right', 'win']) assert.equal((planKeyPress(keys) as { harmless?: boolean }).harmless, true, keys);
for (const keys of ['win+r', 'win+x', 'win+ctrl+f4']) assert.equal((planKeyPress(keys) as { harmless?: boolean }).harmless, false, `asks like other keys: ${keys}`);
assert.deepEqual(planKeyPress('w+shift', 3), { holdMs: 3000, keys: '+w', kind: 'hold', names: 'w+shift' });
assert.equal((planKeyPress('空格', 99) as { holdMs?: number }).holdMs, 10_000, 'never longer than ten seconds');
assert.equal(typeof planKeyPress('^a', 2), 'string', 'held keys are written by name');
assert.equal(planKeyPress('  '), null);
const held = createHoldKeysScript({ holdMs: 3000, keys: 'w+shift' });
assert.match(held, /\} finally \{/u, 'the keys are always let go');
assert.match(held, /\$keys = @\(87,16\)/u);
assert.equal(createHoldKeysScript({ keys: 'nokey' }), null);

// --- windows
let open = [{ hwnd: 1, minimized: false, onTop: false, pid: 5, title: 'A' }, { hwnd: 2, minimized: false, onTop: false, pid: 6, title: 'B' }, { hwnd: 3, minimized: true, onTop: false, pid: 7, title: 'C' }, { hwnd: 9, minimized: false, onTop: true, pid: 99, title: 'AI Pets Hub' }];
const shown: string[] = [];
const arrange = createWindowArrangeService({ dryRun: false, ownPid: 99, platform: 'win32', runScript: async (script: string) => {
  for (const [, hwnd, command] of script.matchAll(/^\[DesktopPetArrange\]::Show\((\d+), (\d)\)$/gmu)) {
    shown.push(`${hwnd}:${command}`);
    open = open.map((window) => (window.hwnd === Number(hwnd) && window.hwnd !== 2 ? { ...window, minimized: command === '6' } : window));
  }
  return JSON.stringify(/SetOnTop\(\d+, \$true\) \}/u.test(script) ? { done: true } : { windows: open });
} });
assert.deepEqual(await arrange({ action: 'front' }), { hwnd: 1, ok: true, title: 'A' }, '“这个窗口” is never hers');
const cleared = await arrange({ action: 'show_desktop' });
assert.deepEqual([cleared.count, cleared.left, shown], [1, ['B'], ['2:6', '1:6']], 'says which ones did not move; her own stays');
shown.length = 0;
assert.equal((await arrange({ action: 'restore_all' })).count, 1);
assert.deepEqual(shown, ['1:9'], 'only what she minimised comes back, not C');
assert.equal((await arrange({ action: 'restore_all' })).error, 'nothing-hidden');
assert.equal((await arrange({ action: 'on_top', hwnd: 1 })).ok, true);
assert.equal((await arrange({ action: 'on_top', hwnd: 9 })).error, 'no-window', 'not her own windows');
for (const action of WINDOW_ARRANGE_ACTIONS) assert.notEqual(describeConversationStep('arrange_window', { action }), '摆放窗口', action);
assert.equal(conversationWindowArrangeTool.confirmation({ action: 'show_desktop' }), null, 'no card');

// --- clipboard
let copied = 'secret';
const clipboard = createClipboardService({
  ClipboardItem: null, clipboard: { clear: () => { copied = ''; }, has: async () => false, readText: async () => copied, writeText: async (text: string) => { copied = text; } },
  nativeImage: { createFromDataURL: (url: string) => ({ isEmpty: () => !url }) }, writeImage: async () => { copied = 'picture'; },
});
assert.equal((await clipboard({ action: 'read' })).text, 'secret');
assert.equal((await clipboard({ action: 'write', text: '你好' })).ok, true);
assert.equal(copied, '你好');
assert.equal((await clipboard({ action: 'write', text: '' })).ok, false);
assert.equal((await clipboard({ action: 'write_image', dataUrl: '' })).ok, false);
await clipboard({ action: 'clear' });
assert.deepEqual(await clipboard({ action: 'read' }), { empty: true, image: false, ok: true });
const capability = CLIPBOARD_CAPABILITIES[0];
assert.equal(capability.confirmWhen!({ action: 'read' }, '看看我刚复制的是什么'), false);
assert.equal(capability.confirmWhen!({ action: 'read' }, '今天天气怎么样'), true, 'what is copied may be a password: not on her own idea');
assert.equal(capability.confirmWhen!({ action: 'write' }, '写首诗'), false);

// --- a screenshot as a file
const folder = mkdtempSync(path.join(tmpdir(), 'pet-picture-'));
const picture = createPictureFileService({ app: { getPath: () => folder }, isSensitivePath: (target: string) => target.includes('secret'), now: () => new Date(2026, 11, 25, 1, 2, 3) });
const dataUrl = `data:image/png;base64,${Buffer.from('x').toString('base64')}`;
assert.equal(path.basename((await picture({ dataUrl, folder: '桌面' })).path), '屏幕截图 2026-12-25 010203.png');
assert.equal(path.basename((await picture({ dataUrl })).path), '屏幕截图 2026-12-25 010203 (2).png', 'never over a file');
assert.equal(readdirSync(folder).length, 2);
assert.equal((await picture({ dataUrl, folder: 'somewhere' })).ok, false);
assert.equal((await picture({ dataUrl, folder: path.join(folder, 'secret') })).ok, false);
assert.equal((await picture({ dataUrl: 'data:text/html;base64,eA==' })).ok, false, 'pictures only');
rmSync(folder, { force: true, recursive: true });

// --- how the computer is doing
const text = describeComputerStatus({
  battery: { minutes: 95, percent: 40, status: 1 },
  disks: [{ free: 10, label: '', name: 'C:', size: 352 }],
  gpus: [{ load: '37', name: 'RTX', temperature: '55.22', total: '8188', used: '2023' }],
  network: { adapter: '以太网', address: '192.168.1.5', internet: { lost: 0, ms: 16 }, names: true, namesMs: 11, router: { lost: 1, ms: 2 }, wifi: '' },
  performance: { byCpu: [], byMemory: [{ count: 9, cpu: 1, label: 'Google Chrome', mb: 2048, name: 'chrome' }], cpu: 7, memoryFree: 4, memoryTotal: 16 },
});
assert.match(text, /电量 40%，正在用电池，大约还能用 1 小时 35 分钟/u);
assert.match(text, /C: 剩 10 GB，共 352 GB，快满了/u);
assert.match(text, /Google Chrome（chrome） 2\.0 GB/u);
assert.match(text, /没连 Wi-Fi，走的是「以太网」.*4 次丢了 1 次/u);
assert.match(describeComputerStatus({ battery: { minutes: 71582788, percent: 80, status: 2 } }), /电量 80%，接着电源/u, 'on the charger Windows gives a nonsense time');
assert.match(describeComputerStatus({ battery: null }), /没有电池/u);
assert.equal((await createComputerStatusService({ platform: 'win32', runScript: async () => '{}' })({ about: 'passwords' })).ok, false);
for (const id of ['clipboard.use', 'computer.status']) assert.ok(listPlatformCapabilities().some((item) => item.id === id), id);
console.log('computer window and status smoke ok');
