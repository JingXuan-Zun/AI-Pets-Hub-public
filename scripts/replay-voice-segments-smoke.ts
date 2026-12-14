// Replaying a message: queued sentence by sentence (not one 30 s block), forced past the auto-read
// switch, stage directions not read out, and each sentence carries the mood written before it.
import { strict as assert } from 'node:assert';
import { enqueueReplayVoiceSegments } from '../src/components/chat/replayVoiceSegments';
import { extractQueuedReplyStreamingSpeech, resolveReplySpeechSegmentationProfile } from '../src/components/chat/queuedReplyStreamingSpeechUtils';
import { DEFAULT_CONFIG } from '../src/constants';

const profile = resolveReplySpeechSegmentationProfile({ ...DEFAULT_CONFIG.settings, ttsProvider: 'gpt-sovits' });

type Call = { text: string; token: number; petId: string | null; mood: string | null | undefined; force: boolean | undefined };

function run(text: string, skipBracketContent = true) {
  const calls: Call[] = [];
  const queued = enqueueReplayVoiceSegments({
    enqueue: (segment, token, petId, mood, force) => calls.push({ text: segment, token, petId, mood, force }),
    extractStreamingSpeech: (buffer, hasQueued) => extractQueuedReplyStreamingSpeech(buffer, hasQueued, 0, profile),
    playbackToken: 7,
    skipBracketContent,
    targetPetId: 'companion-pet-2',
    text,
  });
  return { calls, queued };
}

const message = '（把茶杯推到你手边）今天辛苦了呢。先喝口热茶，暖暖身子，别急着说话。晚饭我已经备好了，汤在锅里温着，菜等你坐下再炒。'
  + '【情绪:担心】你这几天总是很晚才睡，眼睛下面都有些发青了，我看着心里也不踏实。'
  + '（脸颊微微泛红）今晚就早点歇下吧，我就在这儿陪着你，哪儿也不去。';
const { calls, queued } = run(message);

assert.equal(queued, calls.length, 'returns how many were queued');
assert.ok(calls.length >= 3, `several sentences, not one block (got ${calls.length})`);
assert.ok(calls.every((call) => call.force === true && call.token === 7 && call.petId === 'companion-pet-2'), 'forced, same token and speaker');
const spoken = calls.map((call) => call.text).join('');
assert.ok(!/[（）【】]|茶杯推到|情绪|脸颊/u.test(spoken), 'stage directions and markers are not read out');
assert.ok(spoken.replace(/\s/gu, '').includes('今天辛苦了呢') && spoken.includes('哪儿也不去'), 'whole message is read');
const moodOf = (fragment: string) => calls.find((call) => call.text.includes(fragment))?.mood;
assert.equal(moodOf('今天辛苦了'), null, 'first sentence: no mood cue yet');
assert.equal(moodOf('发青'), 'worried', 'sentence after 【情绪:担心】 is worried');
assert.equal(moodOf('早点歇下'), 'shy', 'sentence after （脸颊微微泛红） is shy');

// a message that is only a stage direction queues nothing (the caller then falls back)
assert.equal(run('（轻轻点头）').queued, 0, 'nothing to read');
// with bracket reading on, the direction is read too
assert.ok(run('（轻轻点头）好的。', false).calls.map((call) => call.text).join('').includes('轻轻点头'), 'brackets read when the setting says so');

console.log(`replay-voice-segments-smoke passed: ${calls.length} sentences, moods ${calls.map((call) => call.mood ?? '-').join('/')}`);
