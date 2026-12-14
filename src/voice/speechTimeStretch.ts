// Speed up / slow down speech without changing its pitch (WSOLA), like a video player's speed button.
// Playing an AudioBufferSourceNode at playbackRate != 1 is a tape-speed change: the voice goes high and
// thin when faster and deep when slower, so beyond about ±0.5x she no longer sounds like herself.
// Here the sound is cut into short overlapping pieces and laid back at a different spacing; each piece
// keeps its own pitch, and each is nudged (±12 ms) to where it lines up best with the one before.

const FRAME_SEC = 0.04;
const TOLERANCE_SEC = 0.012;
const COMPARE_STEP = 4;
const NO_CHANGE_EPSILON = 0.02;

export function isSpeechRateUnchanged(rate: number) {
  return !Number.isFinite(rate) || Math.abs(rate - 1) < NO_CHANGE_EPSILON;
}

function hannWindow(length: number) {
  const window = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1));
  }
  return window;
}

function mixToMono(channels: Float32Array[]) {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(channels[0].length);
  for (const channel of channels) {
    for (let i = 0; i < mono.length; i += 1) mono[i] += channel[i] / channels.length;
  }
  return mono;
}

/** Where the next piece should start so it continues the previous one most smoothly. */
function bestAlignedStart(mono: Float32Array, nominal: number, natural: number, tolerance: number, compareLength: number) {
  const maxStart = mono.length - compareLength;
  if (natural < 0 || natural > maxStart) return Math.max(0, Math.min(maxStart, nominal));
  let best = Math.max(0, Math.min(maxStart, nominal));
  let bestScore = -Infinity;
  const from = Math.max(0, nominal - tolerance);
  const to = Math.min(maxStart, nominal + tolerance);
  for (let start = from; start <= to; start += 1) {
    let dot = 0;
    let energy = 1e-9;
    for (let i = 0; i < compareLength; i += COMPARE_STEP) {
      const sample = mono[start + i];
      dot += sample * mono[natural + i];
      energy += sample * sample;
    }
    const score = dot / Math.sqrt(energy);
    if (score > bestScore) {
      bestScore = score;
      best = start;
    }
  }
  return best;
}

/** Same sound, `rate` times faster (rate 1.5 → two thirds as long), pitch unchanged. */
export function timeStretchChannels(channels: Float32Array[], sampleRate: number, rate: number): Float32Array[] {
  const inputLength = channels[0]?.length ?? 0;
  const frame = Math.max(64, Math.round(sampleRate * FRAME_SEC) & ~1);
  if (isSpeechRateUnchanged(rate) || inputLength < frame * 2) return channels.map((channel) => channel.slice());

  const synthesisHop = frame / 2;
  const analysisHop = synthesisHop * rate;
  const tolerance = Math.round(sampleRate * TOLERANCE_SEC);
  const outputLength = Math.max(1, Math.round(inputLength / rate));
  const window = hannWindow(frame);
  const mono = mixToMono(channels);
  const outputs = channels.map(() => new Float32Array(outputLength + frame));
  const weight = new Float32Array(outputLength + frame);

  let previousStart = 0;
  for (let k = 0; ; k += 1) {
    const outputStart = k * synthesisHop;
    const nominal = Math.round(k * analysisHop);
    if (outputStart >= outputLength || nominal >= inputLength - 1) break;
    const start = k === 0
      ? 0
      : bestAlignedStart(mono, Math.min(nominal, inputLength - frame), previousStart + synthesisHop, tolerance, frame);
    const length = Math.min(frame, inputLength - start, outputs[0].length - outputStart);
    for (let c = 0; c < channels.length; c += 1) {
      const input = channels[c];
      const output = outputs[c];
      for (let i = 0; i < length; i += 1) output[outputStart + i] += input[start + i] * window[i];
    }
    for (let i = 0; i < length; i += 1) weight[outputStart + i] += window[i];
    previousStart = start;
  }

  return outputs.map((output) => {
    const result = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i += 1) {
      // Every covered sample is normalized, even at the very edges where the window is tiny
      // (a threshold there left the first few samples unscaled and made a click).
      result[i] = weight[i] > 1e-9 ? output[i] / weight[i] : 0;
    }
    return result;
  });
}

/** A new AudioBuffer at the chosen speed (pitch kept); the same buffer back when the speed is 1x. */
export function timeStretchAudioBuffer(buffer: AudioBuffer, rate: number): AudioBuffer {
  if (isSpeechRateUnchanged(rate) || typeof AudioBuffer === 'undefined') return buffer;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const stretched = timeStretchChannels(channels, buffer.sampleRate, rate);
  const result = new AudioBuffer({ length: stretched[0].length, numberOfChannels: stretched.length, sampleRate: buffer.sampleRate });
  stretched.forEach((channel, c) => result.copyToChannel(channel, c));
  return result;
}
