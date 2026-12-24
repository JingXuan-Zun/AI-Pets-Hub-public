// Smoke: our phone app gets her voice as a small first clip, then longer clips (whole sentences up
// to about 80 characters), so she starts soon and the next clip is ready before the current ends;
// the finished reply only adds what was not spoken while it streamed.
import assert from 'node:assert/strict';
import { splitGrowingVoicePieces, withShortFirstPiece } from '../src/phone-channel/phoneOwnerChannel';
import { extractReadySpeechSegments } from '../src/components/chat/streamingSpeechBoundaryUtils';

const text = '今天天气很好，阳光暖暖的，风也不大，适合出去走走。我们去公园吧！要不要带上伞？嗯。'
  + '晚上回来我给你做好吃的，想吃什么都可以告诉我，我们一起去超市买菜好不好呀。';
const fast = splitGrowingVoicePieces([text], true);
assert.ok(fast[0].length <= 24, 'small first clip');
assert.ok(fast.slice(1).every((piece) => piece.length <= 80), 'later clips at most about 80');
assert.ok(fast.length < 6, 'not one clip per sentence');
assert.equal(fast.join(''), text, 'nothing lost or doubled');
const later = splitGrowingVoicePieces([text], false);
assert.ok(later[0].length > 24 && later[0].length <= 40, 'a continuation starts with a medium clip');
assert.equal(later.join(''), text);
assert.deepEqual(withShortFirstPiece(['短的。']), ['短的。']);

// Streaming: the segments ready in a prefix are the first segments of the finished text.
const full = '你回来啦。今天过得怎么样？我给你留了晚饭，在锅里热着呢。快去洗手吧！';
const partial = extractReadySpeechSegments(full.slice(0, 20), { flushAll: false });
const final = extractReadySpeechSegments(full, { flushAll: true });
const ready = partial.remaining.trim() ? partial.segments.length : Math.max(0, partial.segments.length - 1);
assert.deepEqual(partial.segments.slice(0, ready), [...final.segments, final.remaining.trim()].filter(Boolean).slice(0, ready));
console.log('phone-voice-fine-split-smoke: ok');
