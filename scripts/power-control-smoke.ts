// 12-03 (user): "帮我关电脑". Shutdown/restart only through shutdown.exe with a countdown of at least a
// minute, asked on a card every time, stopped by unsaved documents; sleep needs no card; cancel works.
// Nothing real runs here: shutdown.exe and PowerShell are faked.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { minutesUntil, durationText, powerDelaySeconds, POWER_CAPABILITIES } from '../src/platform-capabilities/powerCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';

const require = createRequire(import.meta.url);
const { createPowerControlService, UNSAVED_TITLE } = require('../electron/powerControlService.cjs');

const calls: string[][] = [];
let windows = '微信\nAI Pets Hub\n';
const exec = async (file: string, args: string[]) => {
  calls.push([file, ...args]);
  if (file === 'powershell.exe') return { code: 0, stderr: '', stdout: windows };
  return { code: 0, stderr: '', stdout: '' };
};
const service = createPowerControlService({ exec, platform: 'win32' });

let result = await service.control({ action: 'shutdown', delaySeconds: 5 });
assert.equal(result.ok, true);
assert.equal(result.seconds, 10, 'never less than 10 s (12-04: a minute was too long)');
assert.deepEqual(calls.at(-1)!.slice(0, 4), ['shutdown.exe', '/s', '/t', '10']);
result = await service.control({ action: 'restart', delaySeconds: 1800 });
assert.deepEqual(calls.at(-2), ['shutdown.exe', '/a'], 'an earlier countdown is replaced');
assert.deepEqual(calls.at(-1)!.slice(0, 4), ['shutdown.exe', '/r', '/t', '1800']);
assert.equal((await service.control({ action: 'status' })).scheduled.kind, 'restart');
assert.equal((await service.control({ action: 'cancel' })).cancelled, true);
assert.deepEqual(calls.at(-1), ['shutdown.exe', '/a']);
assert.equal((await service.control({ action: 'status' })).scheduled, null);

windows = '*无标题 - 记事本\n报告.docx* - Word\n微信\n';
const before = calls.length;
result = await service.control({ action: 'shutdown' });
assert.deepEqual([result.ok, result.reason, result.unsaved.length], [false, 'unsaved', 2], 'unsaved documents stop it');
assert.ok(!calls.slice(before).some((call) => call[0] === 'shutdown.exe'), 'nothing scheduled');
assert.equal((await service.control({ action: 'shutdown', ignoreUnsaved: true })).ok, true, 'the user said go ahead');
for (const title of ['微信', 'Visual Studio Code', 'C:\Windows\system32\cmd.exe']) assert.ok(!UNSAVED_TITLE.test(title), title);

assert.equal((await createPowerControlService({ exec, platform: 'darwin' }).control({ action: 'shutdown' })).ok, false, 'Windows only');
const dry = createPowerControlService({ dryRun: true, exec: async () => { throw new Error('dry run must not execute'); }, platform: 'win32' });
assert.equal((await dry.control({ action: 'shutdown', ignoreUnsaved: true })).dryRun, true);

// Her side: a card every time for shutdown/restart (not covered by 今天都允许), none for sleep/cancel/status.
const power = POWER_CAPABILITIES[0];
assert.ok(listPlatformCapabilities().some((item) => item.id === 'power.control'));
assert.equal(power.confirmWhen!({ action: 'shutdown' }), true);
assert.equal(power.irreversible!({ action: 'restart' }), true);
for (const action of ['sleep', 'cancel', 'status']) assert.equal(power.confirmWhen!({ action }), false, action);
const now = new Date(2026, 11, 3, 22, 30);
assert.equal(minutesUntil('23:00', now), 30);
assert.equal(minutesUntil('23点', now), 30);
assert.equal(minutesUntil('22:00', now), 23 * 60 + 30, 'passed today: tomorrow');
assert.equal(powerDelaySeconds({}, now), 10, '"关机" with no time: 10 s');
assert.equal(powerDelaySeconds({ minutes: 0 }, now), 10);
assert.equal(powerDelaySeconds({ minutes: 30 }, now), 1800);
assert.equal(powerDelaySeconds({ seconds: 3 }, now), 10);
assert.equal(powerDelaySeconds({ seconds: 45 }, now), 45);
assert.equal(powerDelaySeconds({ at: '23:00', minutes: 5 }, now), 1800);
assert.equal(durationText(10), '10 秒');
assert.equal(durationText(1800), '30 分钟');
assert.equal(durationText(5400), '1 小时 30 分钟');
assert.match(power.describe!({ action: 'shutdown' }), /^10 秒后关机/);
console.log('power control smoke ok');
