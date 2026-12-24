// One record of what she said unasked (12-24): small talk keeps its distance from it, whatever
// kind it was; what the user waits for is never held back.
import assert from 'node:assert/strict';

const store = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } } });

const { lastSelfStartedSpeechAt, noteSelfStartedSpeech, smallTalkMustWait, SMALL_TALK_GAP_MS } = await import('../src/life-companion/selfStartedSpeech');
const { registerCompanionLineSpeaker, speakCompanionLine } = await import('../src/life-companion/companionLineSpeech');
const { decideProactiveSpeech, talkBlockedBy } = await import('../src/character-cognition/proactiveSpeechRules');

const now = Date.now();
assert.equal(smallTalkMustWait(now), false, 'nothing said yet');

// Any line said on her own is noted, also when there is no voice.
speakCompanionLine('  ', null);
assert.equal(lastSelfStartedSpeechAt(), 0, 'an empty line is no line');
speakCompanionLine('该喝水啦', 'primary');
assert.ok(lastSelfStartedSpeechAt() >= now, 'a reminder is noted');
assert.equal(smallTalkMustWait(), true);

// What the user waits for still comes at once.
const spoken: string[] = [];
registerCompanionLineSpeaker((text) => { spoken.push(text); });
speakCompanionLine('画好了', 'primary');
speakCompanionLine('刚才那个球好险', 'primary', { live: true });
assert.deepEqual(spoken, ['画好了', '刚才那个球好险']);

// Disconnecting reaches the remark she is saying.
const session = new AbortController();
let stopped = false;
registerCompanionLineSpeaker((_text, _petId, options) => { options?.signal?.addEventListener('abort', () => { stopped = true; }); });
speakCompanionLine('这个好看', 'primary', { live: true, signal: session.signal });
session.abort();
assert.equal(stopped, true);

noteSelfStartedSpeech(now);
assert.equal(smallTalkMustWait(now + SMALL_TALK_GAP_MS - 1), true);
assert.equal(smallTalkMustWait(now + SMALL_TALK_GAP_MS), false, 'and then she may');
assert.equal(smallTalkMustWait(now + 30_000, 20_000), false, 'a shorter gap for screen remarks');
assert.equal(smallTalkMustWait(now - 60_000), false, 'a clock set back does not silence her');

// Another window of the app wrote it.
store.set('desktop-pet.self-started-speech.v1', String(now + 5000));
assert.equal(lastSelfStartedSpeechAt(), now + 5000);

// Concerns and the hello after being away wait too; the limits of 11-06 stay as they were.
const free = { justCameBack: false, lastUserMessageAt: null, log: [], now };
assert.equal(talkBlockedBy(free), null);
assert.match(talkBlockedBy({ ...free, lastSelfStartedAt: now - 60_000 }) ?? '', /刚说过别的/u);
assert.equal(talkBlockedBy({ ...free, lastSelfStartedAt: now - SMALL_TALK_GAP_MS }), null);
const hello = decideProactiveSpeech({ candidates: [], chatBusy: false, enabled: true, idleMs: 0, justCameBack: true, lastSelfStartedAt: now - 1000, lastUserMessageAt: null, log: [], now, quietHours: false });
assert.ok('reason' in hello && /刚说过别的/u.test(hello.reason));

console.log('self started speech smoke ok');
