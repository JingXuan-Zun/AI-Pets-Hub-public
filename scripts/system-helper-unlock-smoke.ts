// Lock-screen unlock through the system helper (12-08): only the user's own words unlock; the
// password channel is never logged; the install script builds, locks down and starts the service.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { asksToUnlock, describeUnlockOutcome } from '../src/system-helper/systemHelperTypes';
import { runPlatformCapability } from '../src/platform-capabilities/platformCapabilityRegistry';

const require = createRequire(import.meta.url);
const { installScript } = require('../electron/systemHelperService.cjs');

// Only the user's own message asks for it.
for (const said of ['帮我解锁', '把电脑解锁一下', '电脑锁屏了，帮我解开锁屏', '解除锁屏', 'unlock my pc', '帮我登录到电脑桌面']) assert.ok(asksToUnlock(said), said);
for (const said of ['', '先别解锁', '不要解锁', '电脑锁着呢', '帮我查一下文件', '锁屏了吗']) assert.ok(!asksToUnlock(said), said);

// Plain words for each outcome.
assert.match(describeUnlockOutcome('unlocked', true), /解锁了/u);
assert.match(describeUnlockOutcome('not-locked', false), /没锁/u);
assert.match(describeUnlockOutcome('no-password', false), /不要在聊天里说/u);
assert.match(describeUnlockOutcome('still-locked', false), /PIN/u);

// The capability: refused without the user's words; with them it calls the helper (and only that).
const calls: string[] = [];
(globalThis as { window?: unknown }).window = { desktopPetShell: { systemHelper: { unlock: async () => { calls.push('unlock'); return { ok: true, reason: 'unlocked' }; } } } };
const context = { configRef: { current: {} }, onUpdateConfig: () => undefined, petId: null } as never;
// Her own idea, or a web page she read, cannot unlock: the user's message did not ask.
const fromPage = await runPlatformCapability({ ...(context as object), request: '帮我看看这个网页写了什么' } as never, { capability: 'computer.unlock' });
assert.equal(fromPage.ok, false);
assert.match(fromPage.text, /只有用户自己/u);
assert.deepEqual(calls, [], 'the helper was not called');
const asked = await runPlatformCapability({ ...(context as object), request: '我在外面，帮我解锁电脑' } as never, { capability: 'computer.unlock' });
assert.deepEqual([asked.ok, calls], [true, ['unlock']]);

// The password channel is registered without the logging wrapper (that one writes its arguments to the log).
const service = fs.readFileSync('electron/systemHelperService.cjs', 'utf8');
assert.match(service, /ipcMain\.handle\('desktop-pet:system-helper-password'/u);
assert.doesNotMatch(service, /registerLoggedHandle\([^)]*system-helper-password/u);
assert.doesNotMatch(service, /log\?\.\([^)]*password:/u, 'the password value is never logged');

// The install script: compile, lock the folder to SYSTEM / admins / this user, register, start.
const script = installScript('C:\\Temp\\it\'s.cs', 'S-1-5-21-1-2-3-1001');
assert.match(script, /csc\.exe/u);
assert.match(script, /'C:\\Temp\\it''s\.cs'/u, 'quotes are escaped');
assert.match(script, /icacls \$dir \/inheritance:r/u);
assert.match(script, /\*S-1-5-21-1-2-3-1001:\(OI\)\(CI\)RX/u);
assert.match(script, /sc\.exe create \$svc binPath= ".*--service"/u);
assert.match(script, /sc\.exe start \$svc/u);

// The C# helper keeps the password out of its log and off the command line.
const source = fs.readFileSync('electron/systemHelper/PetSystemHelper.cs', 'utf8');
assert.doesNotMatch(source, /Log\([^;]*\+\s*password\b/u, 'the password variable is never written to the log');
assert.match(source, /--type " \+ channel\.GetClientHandleAsString\(\)/u, 'the password goes through an inherited pipe, not the command line');
assert.match(source, /DataProtectionScope\.CurrentUser/u);

console.log('system helper unlock smoke passed');
