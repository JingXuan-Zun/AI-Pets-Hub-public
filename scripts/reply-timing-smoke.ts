import assert from 'node:assert/strict';
import { describeReplyTiming, noteReplyVoiceStarted, ReplyTiming, type ReplyTimingSummary } from '../src/components/chat/replyTiming';

let now = 1000;
const lines: ReplyTimingSummary[] = [];
const start = (token: number, pet: string | null = 'pet') => new ReplyTiming(token, pet, () => now, (line) => lines.push(line));

// Spoken, with a tool round: the voice starts while the text is still coming.
let timing = start(1);
now += 100; timing.noteRequest();
now += 900; timing.noteText();
now += 500; noteReplyVoiceStarted(1, 'pet', 420.4);
now += 100; timing.noteRequest(); timing.noteText(); noteReplyVoiceStarted(1, 'pet', 9);
assert.equal(lines.length, 0, 'nothing is written before the text is complete');
now += 400; timing.finish('done', 88, true);
assert.deepEqual(lines.pop(), { end: 'done', firstTextMs: 1000, firstVoiceMs: 1500, firstVoiceSynthesisMs: 420, modelRequests: 2, prepareMs: 100, textLength: 88, textMs: 2000 });

// The voice starts after the text: the line waits for it, and is written once.
timing = start(2);
timing.noteRequest(); now += 700; timing.noteText(); timing.finish('done', 5, true);
assert.equal(lines.length, 0);
noteReplyVoiceStarted(3, 'pet', 1); noteReplyVoiceStarted(2, 'other', 1);
assert.equal(lines.length, 0, 'the voice of another reply or character does not count');
now += 1100; noteReplyVoiceStarted(2, 'pet', 1000); noteReplyVoiceStarted(2, 'pet', 1000);
timing.finish('stopped', 0, true);
assert.equal(lines.length, 1);
assert.equal(lines.pop()!.firstVoiceMs, 1800);

// Silent, stopped and failed replies are written at once.
for (const [end, spoken] of [['done', false], ['stopped', true], ['error', true]] as const) {
  start(4).finish(end, 0, spoken);
  assert.deepEqual([lines.length, lines[0].end, lines.pop()!.firstVoiceMs], [1, end, null]);
}
assert.equal(describeReplyTiming({ end: 'done', firstTextMs: 900, firstVoiceMs: null, firstVoiceSynthesisMs: null, modelRequests: 1, prepareMs: 20, textLength: 12, textMs: 1500 }), 'reply timing end=done firstTextMs=900 firstVoiceMs=- firstVoiceSynthesisMs=- modelRequests=1 prepareMs=20 textLength=12 textMs=1500');
console.log('reply timing smoke passed');
