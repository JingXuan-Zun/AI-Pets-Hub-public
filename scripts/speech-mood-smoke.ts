// 13 speech moods: cues she writes pick the tone of the following sentences; voice packs and Live2D
// models without a mood fall back to the nearest one; the old 4 body actions still work alone.
import { strict as assert } from 'node:assert';
import {
  createReplyMoodTracker,
  resolveLastCueMood,
  resolveMoodFromCue,
  resolveSegmentSpeechMood,
  SPEECH_MOODS,
  speechMoodLive2DNames,
  speechMoodPromptList,
  speechMoodVoiceKeys,
} from '../src/voice/speechMood';
import { resolveGptSovitsEmotion } from '../src/voice/gptSovitsEmotion';

let checks = 0;
const ok = (value: unknown, message: string) => { assert.ok(value, message); checks += 1; };
const eq = (actual: unknown, expected: unknown, message: string) => { assert.deepEqual(actual, expected, message); checks += 1; };

eq(SPEECH_MOODS.length, 13, '13 moods');
eq(new Set(SPEECH_MOODS.map((mood) => mood.id)).size, 13, 'unique ids');

// markers and stage directions
eq(resolveMoodFromCue('情绪:害羞'), 'shy', 'marker');
eq(resolveMoodFromCue('情绪：嗔怪'), 'pouty', 'full-width colon');
eq(resolveMoodFromCue('动作:担心'), 'worried', 'action marker naming a mood');
eq(resolveMoodFromCue('脸红着低下头'), 'shy', 'stage direction');
eq(resolveMoodFromCue('板起脸，正色道'), 'serious', 'serious direction');
eq(resolveMoodFromCue('气鼓鼓地瞪了一眼'), 'angry', 'angry direction');
eq(resolveMoodFromCue('伸手理了理衣角'), null, 'no mood in a plain action');
eq(resolveMoodFromCue('脸颊微微泛红'), 'shy', 'shy with a modifier in between');
eq(resolveMoodFromCue('眼眶泛红，低下头'), 'sad', 'teary eyes are sad, not shy');
eq(resolveMoodFromCue('额头发烫'), null, 'a hot forehead is not shyness');
eq(resolveLastCueMood('（笑盈盈）好呀。（随即蹙眉）可你昨晚又熬夜了吧？'), 'worried', 'last cue wins');

// streaming: cues arrive split across chunks; cut-out cues still set the tone
const tracker = createReplyMoodTracker();
eq(tracker.observe('【情'), null, 'half a marker is nothing yet');
eq(tracker.observe('绪:温柔】这样坐着就很好呢。'), 'tender', 'marker completed in next chunk');
eq(tracker.observe('外头再闹，门一关，就只剩我们了。'), 'tender', 'mood carries on');
eq(tracker.observe('（脸颊泛红'), 'tender', 'open stage direction not yet read');
eq(tracker.observe('，别开眼）别只笑不说话呀。'), 'shy', 'stage direction switches the mood');
ok(tracker.observe('x'.repeat(500)) === 'shy', 'long text without cues keeps the mood');

// segment resolution order: cue from the reply > cue in the segment > clear word > body action > neutral
eq(resolveSegmentSpeechMood('好不好呀', { cueMood: 'hopeful', expressionAction: 'HAPPY' }), 'hopeful', 'reply cue first');
eq(resolveSegmentSpeechMood('【情绪:生气】这话我只说一遍。'), 'angry', 'cue inside the segment');
eq(resolveSegmentSpeechMood('我真的好担心你呀。'), 'worried', 'clear mood word in speech');
eq(resolveSegmentSpeechMood('你别害羞嘛，过来坐。'), 'neutral', 'negated mood word is not her mood');
eq(resolveSegmentSpeechMood('今天的面好香。', { expressionAction: 'HAPPY' }), 'happy', 'body action fallback');
eq(resolveSegmentSpeechMood('嗯。'), 'neutral', 'nothing → neutral');
eq(resolveSegmentSpeechMood('有点困了。'), 'neutral', 'one-character words in speech do not count');

// voice: ordered fallback list ending in neutral; old body-action path unchanged
eq(speechMoodVoiceKeys('shy'), ['shy', 'happy', 'neutral'], 'shy falls back to happy');
eq(speechMoodVoiceKeys('angry'), ['angry', 'serious', 'sad', 'neutral'], 'angry chain');
eq(speechMoodVoiceKeys('neutral'), ['neutral'], 'neutral only');
eq(resolveGptSovitsEmotion('HAPPY', 'shy'), 'shy,happy,neutral', 'mood sent as a list');
eq(resolveGptSovitsEmotion('SAD', null), 'sad', 'no mood: old mapping');
eq(resolveGptSovitsEmotion('SLEEPING', 'neutral'), 'sleepy', 'neutral mood keeps the body mapping');
eq(resolveGptSovitsEmotion(null, undefined), 'neutral', 'nothing → neutral');
for (const mood of SPEECH_MOODS) {
  const keys = speechMoodVoiceKeys(mood.id);
  ok(keys[keys.length - 1] === 'neutral' && keys.every((key) => /^[a-z][a-z0-9_-]{0,31}$/u.test(key)), `${mood.id}: valid pack keys ending in neutral`);
}

// Live2D names and the prompt list
eq(speechMoodLive2DNames('neutral'), [], 'neutral shows no special expression');
ok(speechMoodLive2DNames('shy').includes('blush'), 'shy tries blush');
eq(speechMoodPromptList(), '平静、开心、害羞、惊讶、期待、温柔、嗔怪、担心、难过、生气、认真、害怕、困倦', 'prompt list');

console.log(`speech-mood-smoke passed: ${checks} checks`);
