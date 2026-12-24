// 12-24 (user, from the phone): "帮我把电脑关静音" — she could not. The computer's own volume; no card.
// Nothing real changes here: PowerShell is faked.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { VOLUME_CAPABILITIES } from '../src/platform-capabilities/volumeCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';
import { looksLikeActionRequest, mayAnswerQuickly } from '../src/agent/conversation/conversationToolStream';

const require = createRequire(import.meta.url);
const { createVolumeControlService, planVolumeChange } = require('../electron/volumeControlService.cjs');

let sound = { level: 40, muted: false };
let obeys = true;
const scripts: string[] = [];
const runScript = async (script: string) => {
  scripts.push(script);
  const level = /::SetLevel\((\d+)\)$/mu.exec(script);
  const muted = /::SetMuted\(\$(true|false)\)$/mu.exec(script);
  if (obeys && level) sound.level = Number(level[1]);
  if (obeys && muted) sound.muted = muted[1] === 'true';
  return JSON.stringify(sound);
};
const service = createVolumeControlService({ dryRun: false, platform: 'win32', runScript });

const looked = await service.control({ action: 'status' });
assert.deepEqual([looked.ok, looked.level, looked.muted], [true, 40, false]);
assert.equal((await service.control({ action: 'mute' })).muted, true);
assert.equal(sound.level, 40, 'muting keeps the volume');
assert.equal((await service.control({ action: 'unmute' })).muted, false);
assert.equal((await service.control({ action: 'set', percent: 250 })).level, 100);
assert.equal((await service.control({ action: 'down' })).level, 90, '10 when no amount is given');
sound = { level: 95, muted: true };
await service.control({ action: 'up', percent: 20 });
assert.deepEqual(sound, { level: 100, muted: false }, 'louder brings the sound back');
sound = { level: 5, muted: true };
await service.control({ action: 'down' });
assert.deepEqual(sound, { level: 0, muted: true }, 'quieter does not unmute');
assert.equal((await service.control({ action: 'set' })).ok, false, 'no amount: not guessed');
assert.equal((await service.control({ action: 'loud' })).ok, false);
obeys = false;
sound = { level: 40, muted: false };
assert.equal((await service.control({ action: 'mute' })).ok, false, 'reads back: never says done when the computer did not');
assert.equal(planVolumeChange({ action: 'status' }, sound), null);

// Test copies only look.
scripts.length = 0;
const dry = createVolumeControlService({ dryRun: true, platform: 'win32', runScript });
assert.equal((await dry.control({ action: 'mute' })).dryRun, true);
assert.ok(scripts.length > 0 && scripts.every((script) => !/^\[DesktopPetVolume\]::Set/mu.test(script)), 'a test copy never changes the sound');
assert.equal((await createVolumeControlService({ platform: 'darwin', runScript }).control({ action: 'mute' })).ok, false);

const volume = VOLUME_CAPABILITIES[0];
assert.ok(listPlatformCapabilities().some((item) => item.id === 'volume.control'));
assert.equal(volume.confirmWhen!({ action: 'mute' }), false, 'no card');
assert.equal(volume.describe!({ action: 'mute' }), '把电脑静音');
// Asked in passing it is still a request: she thinks first instead of just chatting.
assert.equal(mayAnswerQuickly('我要睡了，电脑静音'), false);
assert.equal(looksLikeActionRequest('帮我把电脑关静音'), true);
console.log('volume control smoke ok');
