// Audit 12-01 item 2: what she says reaches the phone not only right after a phone message, but
// while something started there is still going and whenever the user is away — one channel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phoneRelayReason, readAway, RELAY_AFTER_PHONE_MS, RELAY_FOLLOW_WORK_MS } from '../src/web-learning/phoneShare';

const now = 1_000_000_000;
const base = { available: ['weixin', 'qq'] as Array<'weixin' | 'qq'>, away: false, channel: 'weixin' as const, lastPhoneMessageAt: 0, now, workOngoing: false };

// Right after a phone message.
assert.equal(phoneRelayReason({ ...base, lastPhoneMessageAt: now - 60_000 }), 'phone');
assert.equal(phoneRelayReason({ ...base, lastPhoneMessageAt: now - RELAY_AFTER_PHONE_MS - 1 }), null, 'no longer, nothing going on');
// "一小时后提醒我" / a drawing started from the phone: followed while it is still going.
assert.equal(phoneRelayReason({ ...base, lastPhoneMessageAt: now - 40 * 60_000, workOngoing: true }), 'work');
assert.equal(phoneRelayReason({ ...base, lastPhoneMessageAt: now - RELAY_FOLLOW_WORK_MS - 1, workOngoing: true }), null, 'not forever');
assert.equal(phoneRelayReason({ ...base, workOngoing: true }), null, 'work never started from the phone stays on the computer');
// Away from the computer: reminders, finished drawings, things she brings up — on the preferred channel only.
assert.equal(phoneRelayReason({ ...base, away: true }), 'away');
assert.equal(phoneRelayReason({ ...base, away: true, channel: 'qq' }), null, 'only one channel carries it (WeChat first)');
assert.equal(phoneRelayReason({ ...base, available: ['qq'], away: true, channel: 'qq' }), 'away', 'QQ when WeChat is off');
assert.equal(phoneRelayReason({ ...base, available: [], away: true }), null);

// 12-03: the app the user last wrote from carries it (WeChat may drop the pet's messages silently).
{
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
  const share = await import('../src/web-learning/phoneShare');
  const sent: string[] = [];
  const offWeixin = share.registerPhoneSender('weixin', async () => { sent.push('weixin'); return true; });
  const offQq = share.registerPhoneSender('qq', async () => { sent.push('qq'); return true; });
  assert.deepEqual(share.phoneChannelsAvailable(), ['weixin', 'qq'], 'never wrote from the phone: WeChat, then QQ');
  share.notePhoneChannelUsed('qq');
  assert.deepEqual(share.phoneChannelsAvailable(), ['qq', 'weixin'], 'last written from QQ: QQ first');
  assert.equal(await share.sendToPhone('想去B站看看，可以吗？'), 'qq');
  assert.deepEqual(sent, ['qq']);
  assert.equal(share.phoneRelayReason({ away: true, channel: 'qq', lastPhoneMessageAt: 0, now, workOngoing: false }), 'away', 'the away relay picks QQ');
  assert.equal(share.phoneRelayReason({ away: true, channel: 'weixin', lastPhoneMessageAt: 0, now, workOngoing: false }), null, 'and not WeChat');
  offQq();
  assert.deepEqual(share.phoneChannelsAvailable(), ['weixin'], 'QQ off: WeChat still carries it');
  offWeixin();
  assert.match(readFileSync('src/phone-channel/phoneOwnerChannel.ts', 'utf8'), /notePhoneChannelUsed\(io\.channel\)/u);
}

// Away = 10 minutes without keyboard or mouse; "since" is when that began.
const longIdle = await readAway(async () => 900);
assert.equal(longIdle.away, true);
assert.ok(Math.abs(longIdle.since - (Date.now() - 900_000)) < 2000);
assert.equal((await readAway(async () => 30)).away, false);
assert.equal((await readAway(async () => { throw new Error('x'); })).away, false);

// The shared phone conversation decides with it (12-03, audit item 8), and both bridges go
// through it; online learning no longer sends to the phone on its own.
assert.match(readFileSync('src/phone-channel/phoneOwnerChannel.ts', 'utf8'), /phoneRelayReason\(/u);
for (const file of ['src/qq-bridge/useQqBridge.ts', 'src/weixin-bridge/useWeixinBridge.ts']) {
  const source = readFileSync(file, 'utf8');
  assert.match(source, /createPhoneOwnerChannel\(/u, `${file}: uses the shared phone conversation`);
  assert.doesNotMatch(source, /RELAY_WINDOW_MS|collectQqRelayOutgoing/u, `${file}: no relay of its own`);
}
assert.doesNotMatch(readFileSync('src/web-learning/useWebLearning.ts', 'utf8'), /sendToPhone\(/u);

console.log('phone relay smoke ok');
