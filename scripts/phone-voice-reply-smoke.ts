// Audit 12-01 item 9 (2026-12-03): she decides to reply by voice on the phone, in any words.
import assert from 'node:assert/strict';
import { notePhoneMessage, phoneVoiceRequestedSince, requestPhoneVoiceReply } from '../src/phoneVoiceReply';
import { asksForVoiceReply } from '../src/qq-bridge/qqBridgeSettings';
import { BUILTIN_PLATFORM_CAPABILITIES } from '../src/platform-capabilities/builtinPlatformCapabilities';

// The regex stays a quick path but misses some ways of asking; the tool covers them.
assert.equal(asksForVoiceReply('发语音给我'), true);
assert.equal(asksForVoiceReply('念一下'), false, 'missed by the words, so she uses the tool');

const t0 = 1_000_000;
assert.equal(requestPhoneVoiceReply(t0), false, 'nobody on the phone: no voice');
notePhoneMessage(t0);
assert.equal(phoneVoiceRequestedSince(t0), false, 'not asked yet');
assert.equal(requestPhoneVoiceReply(t0 + 2000), true);
assert.equal(phoneVoiceRequestedSince(t0), true, 'this phone message is answered by voice');
notePhoneMessage(t0 + 60_000);
assert.equal(phoneVoiceRequestedSince(t0 + 60_000), false, 'the next message is not, unless asked again');
assert.equal(requestPhoneVoiceReply(t0 + 60_000 + 11 * 60_000), false, 'too long after the last phone message');

const tool = BUILTIN_PLATFORM_CAPABILITIES.find((capability) => capability.id === 'phone.voice_reply');
assert.ok(tool, 'the tool is offered');
assert.equal(tool!.risk, 'personal', 'runs without asking (only how the reply sounds)');
console.log('phone voice reply smoke ok');
