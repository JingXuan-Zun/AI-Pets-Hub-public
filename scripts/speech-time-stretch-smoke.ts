// Speech speed keeps the pitch: a voiced tone stretched to 0.6x / 1.6x is shorter or longer
// but still at the same pitch, with no clicks; 1x is returned untouched.
import { strict as assert } from 'node:assert';
import { isSpeechRateUnchanged, timeStretchChannels } from '../src/voice/speechTimeStretch';

const SR = 32000;
const F0 = 220;

function voicedTone(seconds: number) {
  const out = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < out.length; i += 1) {
    const t = i / SR;
    // a few harmonics and a slow loudness wobble, roughly like a sung vowel
    out[i] = (0.5 * Math.sin(2 * Math.PI * F0 * t) + 0.25 * Math.sin(2 * Math.PI * 2 * F0 * t)
      + 0.12 * Math.sin(2 * Math.PI * 3 * F0 * t)) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 3 * t));
  }
  return out;
}

/** Pitch by autocorrelation over the middle of the signal. */
function pitchOf(signal: Float32Array) {
  const start = Math.floor(signal.length / 3);
  const length = Math.min(4096, Math.floor(signal.length / 3));
  const sums: Array<[number, number]> = [];
  for (let lag = Math.floor(SR / 500); lag <= Math.floor(SR / 80); lag += 1) {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += signal[start + i] * signal[start + i + lag];
    sums.push([lag, sum]);
  }
  const best = Math.max(...sums.map(([, sum]) => sum));
  // the first peak close to the best one is the period (later peaks are its multiples)
  for (let i = 1; i < sums.length - 1; i += 1) {
    const [lag, sum] = sums[i];
    if (sum >= best * 0.9 && sum >= sums[i - 1][1] && sum >= sums[i + 1][1]) return SR / lag;
  }
  return 0;
}

const input = voicedTone(2);
assert.ok(Math.abs(pitchOf(input) - F0) < 3, 'reference pitch');

for (const rate of [0.6, 0.8, 1.25, 1.6]) {
  const [out] = timeStretchChannels([input], SR, rate);
  const expected = Math.round(input.length / rate);
  assert.equal(out.length, expected, `length at ${rate}x`);
  const pitch = pitchOf(out);
  assert.ok(Math.abs(pitch - F0) < 4, `pitch kept at ${rate}x (got ${pitch.toFixed(1)} Hz, tape-speed would be ${(F0 * rate).toFixed(0)})`);
  let maxJump = 0;
  for (let i = 1; i < out.length; i += 1) maxJump = Math.max(maxJump, Math.abs(out[i] - out[i - 1]));
  assert.ok(maxJump < 0.25, `no clicks at ${rate}x (max step ${maxJump.toFixed(3)})`);
}

// stereo stays in step
const [left, right] = timeStretchChannels([input, input.map((v) => v * 0.5)], SR, 1.4);
assert.equal(left.length, right.length);
for (let i = 1000; i < 1100; i += 1) assert.ok(Math.abs(left[i] * 0.5 - right[i]) < 1e-5, 'channels aligned');

// 1x untouched
assert.ok(isSpeechRateUnchanged(1) && isSpeechRateUnchanged(1.01) && !isSpeechRateUnchanged(1.1));
const same = timeStretchChannels([input], SR, 1)[0];
assert.equal(same.length, input.length);

const t0 = performance.now();
timeStretchChannels([voicedTone(8)], SR, 1.6);
const ms = performance.now() - t0;
assert.ok(ms < 1500, `fast enough for an 8 s line (${ms.toFixed(0)} ms)`);
console.log(`speech-time-stretch-smoke passed (8 s line at 1.6x in ${ms.toFixed(0)} ms)`);
