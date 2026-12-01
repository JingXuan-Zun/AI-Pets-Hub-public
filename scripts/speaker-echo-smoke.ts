import assert from 'node:assert/strict';
import { judgeSpeakerEcho, loudnessCurve, SPEAKER_ECHO } from '../src/voice/speakerEchoRules';

// Made-up "speech": noise whose loudness rises and falls like syllables (seeded, repeatable).
const RATE = 16_000;
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
function speechLike(seconds: number, syllableMs: number, gain = 0.2) {
  const out = new Float32Array(Math.round(seconds * RATE));
  let level = 0; let next = 0;
  for (let i = 0; i < out.length; i += 1) {
    if (i >= next) { level = random() < 0.3 ? 0.02 : 0.3 + random() * 0.7; next = i + Math.round((syllableMs * (0.5 + random())) * RATE / 1000); }
    out[i] = (random() * 2 - 1) * level * gain;
  }
  return out;
}
const mix = (...parts: Array<[Float32Array, number, number]>) => { // [signal, gain, delay samples]
  const length = Math.max(...parts.map(([signal, , delay]) => signal.length + delay));
  const out = new Float32Array(length);
  for (const [signal, gain, delay] of parts) for (let i = 0; i < signal.length; i += 1) out[i + delay] += signal[i] * gain;
  return out;
};
const lead = SPEAKER_ECHO.maxLagMs / SPEAKER_ECHO.frameMs;
const tail = -SPEAKER_ECHO.minLagMs / SPEAKER_ECHO.frameMs;
/** The speakers' curve as the guard sees it: from maxLag before the utterance to -minLag after. */
function speakerWindow(speaker: Float32Array, utteranceStart: number, frames: number) {
  const curve = loudnessCurve(speaker, RATE);
  const startFrame = Math.round(utteranceStart / (RATE * SPEAKER_ECHO.frameMs / 1000)) - lead;
  const window = new Float32Array(frames + lead + tail).fill(SPEAKER_ECHO.floorDb);
  for (let i = 0; i < window.length; i += 1) { const at = startFrame + i; if (at >= 0 && at < curve.length) window[i] = curve[at]; }
  return window;
}

const video = speechLike(8, 180);           // a video talking on the speakers
const user = speechLike(3, 220, 0.25);      // the user, close to the mic
const start = RATE * 2;                     // utterance starts 2 s in
const delay = Math.round(0.12 * RATE);      // speakers → mic: 120 ms
const len = RATE * 3;

// 1. The mic only hears the video (quieter, later, plus room noise) → speaker sound.
const echoOnly = mix([video.subarray(start - delay, start - delay + len), 0.3, 0], [speechLike(3, 40, 0.005), 1, 0]);
const v1 = judgeSpeakerEcho(loudnessCurve(echoOnly, RATE), speakerWindow(video, start, loudnessCurve(echoOnly, RATE).length));
assert.equal(v1.echo, true, `video alone is speaker sound (r=${v1.correlation.toFixed(2)})`);
assert.ok(Math.abs(v1.lagMs - 120) <= 40, `lag found ~120 ms (${v1.lagMs})`);

// 2. The user talks over the video → kept.
const over = mix([user, 1, 0], [video.subarray(start - delay, start - delay + len), 0.3, 0]);
const v2 = judgeSpeakerEcho(loudnessCurve(over, RATE), speakerWindow(video, start, loudnessCurve(over, RATE).length));
assert.equal(v2.echo, false, `user over video is the user (r=${v2.correlation.toFixed(2)})`);

// 3. Speakers silent → never dropped.
const silent = new Float32Array(video.length);
const v3 = judgeSpeakerEcho(loudnessCurve(user, RATE), speakerWindow(silent, start, loudnessCurve(user, RATE).length));
assert.equal(v3.echo, false);
assert.equal(v3.speakerActiveShare, 0);

// 4. No speaker data (system sound unavailable) → never dropped.
assert.equal(judgeSpeakerEcho(loudnessCurve(user, RATE), null).echo, false);

// 5. The user alone while a different video plays → kept.
const v5 = judgeSpeakerEcho(loudnessCurve(user, RATE), speakerWindow(video, start, loudnessCurve(user, RATE).length));
assert.equal(v5.echo, false, `unrelated speaker sound (r=${v5.correlation.toFixed(2)})`);
console.log(`speaker echo smoke ok (echo r=${v1.correlation.toFixed(2)}, over r=${v2.correlation.toFixed(2)}, unrelated r=${v5.correlation.toFixed(2)})`);
