// 12-25 (user): "电脑的控制应该不止这些": the switches of Windows, screens and wallpaper, the volume of one
// program, the microphone, Bluetooth headphones. PowerShell is faked; nothing real changes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseResolution, SCREEN_SETTINGS_CAPABILITIES } from '../src/platform-capabilities/screenSettingsCapabilities';
import { SYSTEM_CONTROL_CAPABILITIES } from '../src/platform-capabilities/systemControlCapabilities';
import { VOLUME_CAPABILITIES } from '../src/platform-capabilities/volumeCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';

const require = createRequire(import.meta.url);
const { createSystemSwitchService, pickPlan, SETTINGS_PAGES, turnNightLight } = require('../electron/computerControl/systemSwitchService.cjs');
const { createDisplaySettingsService, pickDisplay, pickMode } = require('../electron/computerControl/displaySettingsService.cjs');
const { createAppAudioService, groupWireless, matchApps } = require('../electron/computerControl/appAudioService.cjs');
const base = { dryRun: false, platform: 'win32' };

// --- switches: read, change, read back
let radios = [{ kind: 'Bluetooth', on: true, state: 'On' }];
let dark = 1;
let quiet = 'Microsoft.QuietHoursProfile.Unrestricted';
let night: number[] = Array.from({ length: 13 }, () => 0);
let plans = [{ active: true, id: 'a', name: 'Performance' }, { active: false, id: 'b', name: 'Balanced' }, { active: false, id: 'c', name: 'Silent' }, { active: false, id: 'd', name: 'Turbo' }];
let obeys = true;
const opened: string[] = [];
const blockers = new Set<number>();
const timers: (() => void)[] = [];
const switches = createSystemSwitchService({
  ...base, openExternal: async (url: string) => { opened.push(url); }, setTimer: (run: () => void) => { timers.push(run); return timers.length; },
  powerSaveBlocker: { isStarted: (id: number) => blockers.has(id), start: () => { blockers.add(1); return 1; }, stop: (id: number) => blockers.delete(id) },
  runScript: async (script: string) => {
    if (/SetStateAsync/u.test(script)) { if (obeys) radios = radios.map((radio) => ({ ...radio, on: /::On\)/u.test(script) })); return JSON.stringify({ radios }); }
    if (/GetRadiosAsync/u.test(script)) return JSON.stringify({ radios });
    if (/Themes/u.test(script)) { dark = Number(/\$value = (\d)/u.exec(script)?.[1] ?? dark); return JSON.stringify({ now: dark }); }
    if (/QuietHours/u.test(script)) { quiet = /::Set\('([^']+)'\)/u.exec(script)?.[1] ?? quiet; return JSON.stringify({ id: quiet }); }
    if (/bluelight/u.test(script)) { night = /\[byte\[\]\]@\(([\d,]+)\)/u.exec(script)?.[1].split(',').map(Number) ?? night; return JSON.stringify({ bytes: night }); }
    if (/PowerPlan/u.test(script)) { const id = /::Use\('(\w)'\)/u.exec(script)?.[1]; if (id) plans = plans.map((plan) => ({ ...plan, active: plan.id === id })); return JSON.stringify({ plans }); }
    return JSON.stringify({ mode: Number(/\[IntPtr\]2, \[IntPtr\](\d)/u.exec(script)?.[1] ?? 1) });
  },
});
assert.equal((await switches({ action: 'bluetooth' })).on, true);
assert.equal((await switches({ action: 'bluetooth', on: true })).already, true);
assert.equal((await switches({ action: 'bluetooth', on: false })).ok, true);
obeys = false;
assert.equal((await switches({ action: 'bluetooth', on: true })).ok, false, 'reads back: Windows did not let it');
assert.equal((await switches({ action: 'wifi', on: true })).error, 'no-device');
assert.deepEqual([(await switches({ action: 'dark_mode', on: true })).ok, dark], [true, 0]);
assert.deepEqual([(await switches({ action: 'do_not_disturb', on: true })).ok, (await switches({ action: 'do_not_disturb' })).on], [true, true]);
await switches({ action: 'do_not_disturb', on: false });
assert.match(quiet, /Unrestricted$/u);
assert.equal((await switches({ action: 'night_light', on: true })).error, 'needs-page', 'never used on this computer: its page makes the first state');
const off = [...Array.from({ length: 18 }, (_, index) => index), 0x13, ...Array.from({ length: 22 }, () => 7)];
const on = turnNightLight(off, true);
assert.deepEqual([on.length, on[18], on[23], on[24], on[10]], [43, 0x15, 0x10, 0, 11], 'on, and marked as new');
assert.deepEqual(turnNightLight(on, false).length, 41);
night = off;
assert.deepEqual([(await switches({ action: 'night_light', on: true })).ok, night.length], [true, 43]);
assert.equal(pickPlan(plans, '高性能').name, 'Performance');
assert.equal(pickPlan(plans, '安静').name, 'Silent');
assert.equal(pickPlan(plans, '省电').name, 'Silent', 'no saver plan here: the quiet one');
assert.equal(pickPlan(plans, 'turbo').name, 'Turbo');
assert.equal(pickPlan(plans, '随便'), null);
assert.equal((await switches({ action: 'power_plan', value: '平衡' })).used, 'Balanced');
assert.deepEqual([(await switches({ action: 'awake', minutes: 60, on: true })).minutes, blockers.size], [60, 1]);
timers.at(-1)!();
assert.equal(blockers.size, 0, 'an hour later it may sleep again');
await switches({ action: 'settings_page', value: 'bluetooth' });
assert.deepEqual(opened, ['ms-settings:bluetooth']);
assert.equal((await switches({ action: 'settings_page', value: '../evil' })).error, 'no-page', 'only pages of the list');
assert.equal((await switches({ action: 'input_method', hwnd: 5, value: 'english' })).on, false);
assert.equal((await switches({ action: 'constructor' })).ok, false);

// --- screens
const displays = [
  { device: 'D2', modes: ['1920x1080@60', '2560x1440@59', '2560x1440@60'], now: { height: 1440, hz: 60, width: 2560 }, primary: true, x: 0 },
  { device: 'D1', modes: ['1920x1080@165', '2560x1440@60', '2560x1440@165'], now: { height: 1440, hz: 60, width: 2560 }, primary: false, x: 2560 },
];
assert.equal(pickDisplay(displays, '').device, 'D2');
assert.equal(pickDisplay(displays, '副屏').device, 'D1');
assert.equal(pickDisplay(displays, '2').device, 'D1');
assert.deepEqual(pickMode(displays[1], { height: 1080, width: 1920 }), { height: 1080, hz: 165, width: 1920 }, 'the best rate at that size');
assert.equal(pickMode(displays[0], { hz: 59.9 }).hz, 60);
assert.equal(pickMode(displays[0], { hz: 165 }), null);
assert.deepEqual(parseResolution('1920x1080'), { height: 1080, width: 1920 });
assert.deepEqual(parseResolution('调成2K'), { height: 1440, width: 2560 });
let topology = 4;
let screens = displays;
const screenTimers: (() => Promise<void>)[] = [];
const pictures: string[] = [];
const display = createDisplaySettingsService({ ...base, checkPicture: (file: string) => (file.endsWith('.png') ? null : '不是图片'), setTimer: (run: () => Promise<void>) => { screenTimers.push(run); return screenTimers.length; }, runScript: async (script: string) => {
  const mode = /::SetMode\('(\w+)', (\d+), (\d+), (\d+)\)/u.exec(script);
  if (mode) screens = screens.map((screen) => (screen.device === mode[1] ? { ...screen, now: { height: Number(mode[3]), hz: Number(mode[4]), width: Number(mode[2]) } } : screen));
  topology = Number(/::SetTopology\((\d+)\)$/mu.exec(script)?.[1] ?? topology);
  const picture = /::SetWallpaper\('([^']+)'\)/u.exec(script)?.[1];
  if (picture) { const before = pictures.at(-1) ?? 'D:\\old.png'; pictures.push(picture); return JSON.stringify({ before, done: true, now: picture }); }
  return JSON.stringify({ displays: screens, topology });
} });
const faster = await display({ action: 'mode', hz: 165 });
assert.deepEqual([faster.ok, faster.used, faster.now.hz, faster.needsKeep > 0], [true, '副屏', 165, true], 'only the other screen can do 165 Hz: that one');
await screenTimers.at(-1)!();
assert.equal(screens[1].now.hz, 60, 'nobody said it is fine: back as it was');
assert.equal((await display({ action: 'keep' })).error, 'gone-back');
await display({ action: 'mode', height: 1080, width: 1920 });
assert.equal((await display({ action: 'keep' })).ok, true);
assert.equal(screens[0].now.width, 1920);
assert.equal((await display({ action: 'mode', hz: 999 })).error, 'no-mode');
await display({ action: 'projection', value: 'external' });
assert.equal(topology, 8);
await display({ action: 'undo' });
assert.equal(topology, 4);
assert.equal((await display({ action: 'wallpaper', value: 'previous' })).error, 'no-previous');
assert.equal((await display({ action: 'wallpaper', value: 'D:\\new.exe' })).ok, false);
await display({ action: 'wallpaper', value: 'D:\\new.png' });
await display({ action: 'wallpaper', value: 'previous' });
assert.deepEqual(pictures, ['D:\\new.png', 'D:\\old.png']);

// --- one program's volume, the microphone, headphones
let apps = [{ label: 'Google Chrome', level: 80, muted: false, name: 'chrome', pid: 1, playing: true, system: false }, { label: 'Google Chrome', level: 60, muted: false, name: 'chrome', pid: 2, playing: false, system: false }, { label: 'QQ音乐', level: 50, muted: true, name: 'QQMusic', pid: 3, playing: false, system: false }, { label: '', level: 100, muted: false, name: 'Idle', pid: 0, playing: false, system: true }];
let microphoneMuted = false;
let wireless = [{ connected: false, name: '耳机 (WH-1000XM4 Stereo)' }, { connected: false, name: '头戴式耳机 (WH-1000XM4 Hands-Free AG Audio)' }];
const audio = createAppAudioService({ ...base, runScript: async (script: string) => {
  const set = /::Set\(\[int\[\]\]@\(([\d, ]+)\), (-?\d+), (-?\d+)\)/u.exec(script);
  if (set) apps = apps.map((app) => (set[1].split(', ').map(Number).includes(app.pid) ? { ...app, level: Number(set[2]) >= 0 ? Number(set[2]) : app.level, muted: Number(set[3]) >= 0 ? set[3] === '1' : app.muted } : app));
  if (/::MuteMicrophone\(/u.test(script)) microphoneMuted = /MuteMicrophone\(\$true\)/u.test(script);
  if (/::Connect\('WH-1000XM4', \$true\)/u.test(script)) { wireless = wireless.map((device) => ({ ...device, connected: true })); return '{"asked":1}'; }
  return JSON.stringify({ apps, devices: wireless, muted: microphoneMuted });
} });
assert.equal((await audio({ action: 'app' })).apps.length, 3, 'one line per program');
assert.equal((await audio({ action: 'app', app: '浏览器', change: 'down' })).apps[0].level, 60);
assert.deepEqual(apps.map((app) => app.level), [60, 60, 50, 100], 'nothing else moves');
assert.equal((await audio({ action: 'app', app: 'qq音乐', change: 'set', percent: 30 })).apps[0].muted, false, 'a volume asked for is one to hear');
assert.equal((await audio({ action: 'app', app: '微信', change: 'mute' })).error, 'no-app');
assert.equal(matchApps([{ label: 'QQ', name: 'QQ' }, { label: 'QQ音乐', name: 'QQMusic' }], 'QQ').length, 1);
assert.equal((await audio({ action: 'microphone', on: false })).muted, true);
assert.deepEqual(groupWireless(wireless), [{ connected: false, name: 'WH-1000XM4' }], 'one headset, not two');
assert.deepEqual(await audio({ action: 'wireless', device: '我的耳机', on: true }), { ok: true, used: 'WH-1000XM4' });
wireless = [];
assert.equal((await audio({ action: 'wireless', device: '耳机', on: true })).error, 'none-paired');

// --- her side
const system = SYSTEM_CONTROL_CAPABILITIES[0];
assert.equal(system.confirmWhen!({ on: false, what: 'wifi' }), true, 'she and the phone would lose the connection');
assert.equal(system.confirmWhen!({ on: true, what: 'wifi' }), false);
assert.equal(system.confirmWhen!({ on: true, what: 'dark_mode' }), false);
for (const page of Object.keys(SETTINGS_PAGES)) assert.ok(system.args[2].description.includes(page), `she is told about the page ${page}`);
for (const id of ['system.control', 'screen.settings']) assert.ok(listPlatformCapabilities().some((item) => item.id === id), id);
assert.equal(VOLUME_CAPABILITIES[0].describe!({ action: 'down', app: '浏览器' }), '「浏览器」调小');
const calls: Record<string, unknown>[] = [];
(globalThis as Record<string, unknown>).window = { desktopPetShell: { computerControl: async (request: Record<string, unknown>) => {
  calls.push(request);
  return request.action === 'mode' ? { needsKeep: 45, now: { height: 1440, hz: 165, width: 2560 }, ok: true, used: '副屏' } : { ok: true };
} } };
const cards: { irreversible?: boolean; timeoutMs?: number }[] = [];
const answer = (yes: boolean) => ({ requestApproval: async (card: typeof cards[number]) => { cards.push(card); return yes; } }) as never;
const screenTool = SCREEN_SETTINGS_CAPABILITIES[0];
assert.equal((await screenTool.run(answer(true), { action: 'refresh_rate', value: '165' })).ok, true);
assert.equal(calls.at(-1)!.action, 'keep');
assert.deepEqual([cards[0].irreversible, cards[0].timeoutMs! > 0], [true, true], '"今天都允许" does not answer it, and it closes by itself');
assert.equal((await screenTool.run(answer(false), { action: 'refresh_rate', value: '165' })).ok, false);
assert.equal(calls.at(-1)!.action, 'undo');
console.log('computer switches smoke ok');
