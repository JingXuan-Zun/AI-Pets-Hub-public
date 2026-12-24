// 12-24 (user): "电脑通用 agent 还是不够全面". Playback, brightness, sound output, lock screen, ending a stuck
// program. Nothing real happens here: PowerShell is faked.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { endProgramApproval, PROGRAM_END_CAPABILITIES } from '../src/platform-capabilities/programEndCapabilities';
import { MEDIA_CAPABILITIES } from '../src/platform-capabilities/mediaCapabilities';
import { BRIGHTNESS_CAPABILITIES } from '../src/platform-capabilities/brightnessCapabilities';
import { POWER_CAPABILITIES } from '../src/platform-capabilities/powerCapabilities';
import { VOLUME_CAPABILITIES } from '../src/platform-capabilities/volumeCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';
import { looksLikeActionRequest, mayAnswerQuickly } from '../src/agent/conversation/conversationToolStream';

const require = createRequire(import.meta.url);
const { createMediaControlService, planMediaCommand } = require('../electron/computerControl/mediaControlService.cjs');
const { createScreenBrightnessService, listScreens, planBrightness } = require('../electron/computerControl/screenBrightnessService.cjs');
const { createAudioOutputService, matchOutputs } = require('../electron/computerControl/audioOutputService.cjs');
const { createProgramEndService, findPrograms } = require('../electron/computerControl/programEndService.cjs');
const { createPowerControlService } = require('../electron/powerControlService.cjs');
const win = { dryRun: false, platform: 'win32' };

// --- playback
const player = (app: string, status: string, title = app) => ({ app, artist: '', status, title });
const state = { current: 'Chrome.X', players: [player('QQMusic.exe', 'Playing'), player('Chrome.X', 'Paused'), player('electron.app.AI Pets Hub', 'Playing')] };
assert.deepEqual(planMediaCommand('pause', state).targets.map((entry: { app: string }) => entry.app), ['QQMusic.exe'], 'her own voice is not a player');
assert.deepEqual(planMediaCommand('next', state).targets.map((entry: { app: string }) => entry.app), ['QQMusic.exe'], 'the one that plays');
assert.equal(planMediaCommand('play', state).done, true, 'already playing');
const silent = { current: 'Chrome.X', players: [player('QQMusic.exe', 'Paused'), player('Chrome.X', 'Paused')] };
assert.equal(planMediaCommand('pause', silent).done, true, 'nothing plays: pausing must not start it');
assert.equal(planMediaCommand('play', silent).targets[0].app, 'Chrome.X', 'the last one used');
assert.equal(planMediaCommand('pause', { current: '', players: [] }).none, true);
const sent: string[] = [];
const mediaOf = (reached: boolean) => createMediaControlService({ ...win, runScript: async (script: string) => {
  sent.push(script);
  return JSON.stringify(/TrySkipNextAsync/u.test(script) ? { players: [{ ...player('QQMusic.exe', 'Playing', '新歌'), accepted: true, reached }] } : state);
} });
assert.deepEqual(await mediaOf(true)({ action: 'next' }).then((result: { ok: boolean; reached: boolean }) => [result.ok, result.reached]), [true, true]);
assert.equal((await mediaOf(false)({ action: 'next' })).reached, false, 'accepted but not seen: said so');
sent.length = 0;
assert.equal((await createMediaControlService({ dryRun: true, platform: 'win32', runScript: async (script: string) => { sent.push(script); return JSON.stringify(state); } })({ action: 'next' })).dryRun, true);
assert.equal(sent.length, 1, 'a test copy only looks');

// --- brightness
const raw = { builtin: [80], external: [{ index: 1, max: 50, min: 0, now: 20 }] };
const screens = listScreens(raw);
assert.deepEqual(screens.map((screen: { level: number; name: string }) => [screen.name, screen.level]), [['笔记本屏幕', 80], ['外接屏幕', 40]]);
assert.deepEqual(planBrightness({ action: 'down' }, screens).map((screen: { target: number }) => screen.target), [60, 20], 'each from its own level');
assert.deepEqual(planBrightness({ action: 'set', percent: 300, screen: 'external' }, screens).map((screen: { target: number }) => screen.target), [100]);
let external = 20;
const brightness = (obeys: boolean) => createScreenBrightnessService({ ...win, runScript: async (script: string) => {
  const wanted = /::Set\(1, (\d+)\)/u.exec(script);
  if (wanted && obeys) external = Number(wanted[1]);
  return JSON.stringify({ builtin: [/Brightness = \[byte\]70/u.test(script) ? 70 : 80], external: [{ ...raw.external[0], now: external }] });
} });
const both = await brightness(true)({ action: 'set', percent: 70 });
assert.deepEqual([both.ok, both.missed, external], [true, [], 35], 'the monitor has its own scale');
external = 20;
const half = await brightness(false)({ action: 'set', percent: 70 });
assert.deepEqual([half.ok, half.missed], [true, ['外接屏幕']], 'one did not listen: named');
assert.equal((await brightness(false)({ action: 'set', percent: 100, screen: 'external' })).ok, false);
assert.equal((await brightness(true)({ action: 'set', percent: null })).ok, false, 'not guessed');
assert.equal((await createScreenBrightnessService({ ...win, runScript: async () => '{"builtin":[],"external":[]}' })({ action: 'up' })).error, 'no-screen');

// --- sound output
const outputs = [{ current: true, id: 'a', name: '扬声器 (Realtek(R) Audio)' }, { current: false, id: 'b', name: '耳机 (AirPods Pro)' }, { current: false, id: 'c', name: 'U27 (NVIDIA High Definition Audio)' }];
for (const [words, id] of [['耳机', 'b'], ['airpods', 'b'], ['音箱', 'a'], ['Realtek', 'a'], ['显示器', 'c']]) assert.deepEqual(matchOutputs(outputs, words).map((output: { id: string }) => output.id), [id], words);
assert.deepEqual(matchOutputs(outputs, ''), []);
let used = 'a';
const audio = (devices: typeof outputs, dryRun = false) => createAudioOutputService({ dryRun, platform: 'win32', runScript: async (script: string) => {
  used = /::Use\('(\w)'\)/u.exec(script)?.[1] ?? used;
  return JSON.stringify({ outputs: devices.map((device) => ({ ...device, current: device.id === used })) });
} });
assert.deepEqual(await audio(outputs)({ action: 'use_output', device: '耳机' }).then((result: { ok: boolean; used: string }) => [result.ok, result.used, used]), [true, '耳机 (AirPods Pro)', 'b']);
assert.equal((await audio(outputs)({ action: 'use_output', device: '耳机' })).already, true);
assert.equal((await audio([outputs[0]])({ action: 'use_output', device: '耳机' })).error, 'no-such-output', 'not connected: said so');
assert.equal((await audio([...outputs, { ...outputs[1], id: 'd', name: '耳机 (罗技)' }])({ action: 'use_output', device: '耳机' })).error, 'several');
used = 'a';
await audio(outputs, true)({ action: 'use_output', device: '耳机' });
assert.equal(used, 'a', 'a test copy changes nothing');

// --- ending a program
const process = (pid: number, name: string, extra = {}) => ({ description: '', hers: false, mb: 100, name, parent: 1, path: `C:\\Apps\\${name}`, pid, startedAt: pid * 1000, ...extra });
const running = {
  processes: [
    process(10, 'Weixin.exe', { description: '微信' }), process(11, 'Weixin.exe', { description: '微信', parent: 10 }),
    process(20, 'chrome.exe', { description: 'Google Chrome' }), process(21, 'chrome.exe', { description: 'Google Chrome', hers: true }),
    process(30, 'explorer.exe', { description: 'Windows 资源管理器' }), process(40, 'node.exe'), process(41, 'node.exe', { parent: 2 }),
    process(50, 'QQ.exe', { description: 'QQ' }), process(51, 'QQMusic.exe', { description: 'QQ音乐' }),
    process(60, 'electron.exe', { path: 'C:\\pet\\electron.exe' }), process(70, 'secret.exe', { path: '' }), process(80, 'Game.exe', { description: '我的游戏' }), process(81, 'mod.exe', { parent: 80 }),
  ],
  windows: [
    { hung: true, pid: 10, title: '微信' }, { hung: false, pid: 20, title: '微信网页版 - Google Chrome' }, { hung: false, pid: 21, title: '必应 - Google Chrome' }, { hung: true, pid: 30, title: '下载' },
    { hung: false, pid: 50, title: 'QQ' }, { hung: false, pid: 51, title: 'QQ音乐' }, { hung: true, pid: 60, title: 'AI Pets Hub' }, { hung: false, pid: 70, title: 'secret' }, { hung: false, pid: 80, title: '关卡一' },
  ],
};
const look = (words: string) => findPrograms(running, words, ['C:\\pet']);
const pids = (words: string) => look(words).programs.map((program: { processes: { pid: number }[] }) => program.processes.map((entry) => entry.pid));
assert.deepEqual(pids('微信'), [[10, 11]], 'with its own helpers, not the web page of that name');
assert.deepEqual(pids('卡死的那个微信'), [[10, 11]]);
assert.deepEqual(pids('chrome'), [[20]], 'never her own browser');
assert.deepEqual(pids('QQ'), [[50]], 'QQ is not QQ音乐');
assert.deepEqual(pids('我的游戏'), [[80]], 'what it started lives on');
assert.deepEqual(pids(''), [[10, 11]], '“没反应的那个”: hung ones, not Windows and not herself');
assert.equal(look('explorer').protectedName, 'explorer.exe');
assert.equal(look('electron').protectedName, 'electron.exe', 'not the app itself');
assert.equal(look('secret').protectedName, 'secret.exe', 'Windows does not let us look: not ours');
assert.deepEqual(look('node').unclear, { count: 2, name: 'node.exe' }, 'unrelated ones in the back: not guessed');
assert.ok(look('谷歌浏览器').open.includes('Google Chrome'), 'not found: what is open, to pick from');

let clock = 1000;
const ends: string[] = [];
const ending = createProgramEndService({ ...win, now: () => clock, runScript: async (script: string) => {
  if (!/\.Kill\(\)/u.test(script)) return JSON.stringify(running);
  ends.push(script);
  return '{"denied":[],"left":[],"ended":2}';
} });
const found = await ending({ action: 'find', name: '微信' });
assert.equal('processes' in found.programs[0], false, 'process numbers stay on this side');
assert.equal((await ending({ action: 'end', ticket: 'made-up' })).error, 'expired');
assert.equal(ends.length, 0, 'only what was found can be ended');
assert.equal((await ending({ action: 'end', ticket: (await ending({ action: 'find', name: '微信' })).ticket })).ok, true);
assert.match(ends[0], /id = 10; startedAt = 10000.*id = 11; startedAt = 11000/u, 'checked against the start time');
const late = await ending({ action: 'find', name: '微信' });
clock += 16 * 60_000;
assert.equal((await ending({ action: 'end', ticket: late.ticket })).error, 'expired');

// --- lock screen
const runs: string[][] = [];
const power = createPowerControlService({ dryRun: true, exec: async (...call: string[]) => { runs.push(call); return { code: 0, stderr: '', stdout: '' }; }, platform: 'win32' });
assert.equal((await power.control({ action: 'lock' })).dryRun, true);
assert.equal(runs.length, 0);
const lock = POWER_CAPABILITIES[0];
assert.equal(lock.confirmWhen!({ action: 'lock' }, '帮我锁屏'), false, 'asked for: no card');
assert.equal(lock.confirmWhen!({ action: 'lock' }, '今天天气怎么样'), true, 'not asked for: a card');

// --- her side
for (const id of ['media.control', 'screen.brightness', 'program.end']) assert.ok(listPlatformCapabilities().some((item) => item.id === id), id);
for (const capability of [MEDIA_CAPABILITIES[0], BRIGHTNESS_CAPABILITIES[0], VOLUME_CAPABILITIES[0]]) assert.equal(capability.confirmWhen!({}), false, `${capability.id}: no card`);
const card = endProgramApproval({ file: 'Weixin.exe', hung: true, label: '微信', mb: 800, windows: ['微信'] });
assert.equal(card.irreversible, true, 'asked every time');
assert.match(card.detail, /Weixin\.exe，没有响应.*没保存的内容会丢/u);

const asked: string[] = [];
const bridge = { computerControl: async (request: { action: string }) => { asked.push(request.action); return request.action === 'find' ? { ok: true, programs: [{ file: 'Weixin.exe', hung: true, label: '微信', mb: 1, windows: ['微信'] }], ticket: 't' } : { ok: true }; } };
(globalThis as Record<string, unknown>).window = { desktopPetShell: bridge };
const context = (yes: boolean) => ({ requestApproval: async () => yes }) as never;
const no = await PROGRAM_END_CAPABILITIES[0].run(context(false), { name: '微信' });
assert.deepEqual([no.ok, asked], [false, ['find']], 'a no ends nothing');
assert.equal((await PROGRAM_END_CAPABILITIES[0].run(context(true), { name: '微信' })).ok, true);
assert.equal((await PROGRAM_END_CAPABILITIES[0].run({} as never, { name: '微信' })).ok, false, 'nobody to ask: not done');
assert.equal(asked.filter((action) => action === 'end').length, 1);

for (const text of ['下一首', '帮我锁屏', '强制结束微信']) assert.equal(looksLikeActionRequest(text), true, text);
for (const text of ['我觉得屏幕太亮了', '你帮我锁屏', '微信卡死了，好烦', '我想换耳机']) assert.equal(mayAnswerQuickly(text), false, text);
console.log('computer control smoke ok');
