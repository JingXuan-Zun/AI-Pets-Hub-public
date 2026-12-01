// Speaker sound is not the user (2026-11-26, user: in voice chat she heard a video playing on the
// speakers and took it for the user). The browser's echo cancellation only removes sound this app
// plays itself; a video in another program reaches the mic untouched. So while the mic listens,
// the loudness of what the speakers play (Windows loopback) is followed too, and an utterance
// whose loudness rises and falls with the speakers' is dropped as speaker sound. The user talking
// over a video still gets through: their voice, close to the mic, breaks the match.
//
// Only loudness curves are compared; nothing is recorded, recognized or sent. Pure, for tests.

export const SPEAKER_ECHO = {
  /** One loudness value per this many milliseconds. */
  frameMs: 20,
  /** The mic hears the speakers a little later (sound travel + processing + timer jitter). */
  minLagMs: -200,
  maxLagMs: 700,
  /** Speakers quieter than this (dBFS) count as silent. */
  speakerActiveDb: -50,
  /** The speakers must be playing for at least this share of the utterance. */
  minSpeakerActiveShare: 0.5,
  /** Loudness curves this alike = the same sound. */
  minCorrelation: 0.65,
  /** Below this, values are clamped (silence carries no shape). */
  floorDb: -70,
} as const;

/** Loudness (dBFS, clamped at the floor) of every frame of samples. */
export function loudnessCurve(samples: ArrayLike<number>, sampleRate: number, frameMs: number = SPEAKER_ECHO.frameMs) {
  const size = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const frames = Math.floor(samples.length / size);
  const curve = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let index = frame * size; index < (frame + 1) * size; index += 1) sum += samples[index] * samples[index];
    const rms = Math.sqrt(sum / size);
    curve[frame] = Math.max(SPEAKER_ECHO.floorDb, 20 * Math.log10(rms || 1e-9));
  }
  return curve;
}

function pearson(left: ArrayLike<number>, right: ArrayLike<number>, rightOffset: number, length: number) {
  let sumLeft = 0; let sumRight = 0;
  for (let index = 0; index < length; index += 1) { sumLeft += left[index]; sumRight += right[index + rightOffset]; }
  const meanLeft = sumLeft / length; const meanRight = sumRight / length;
  let cross = 0; let varLeft = 0; let varRight = 0;
  for (let index = 0; index < length; index += 1) {
    const a = left[index] - meanLeft; const b = right[index + rightOffset] - meanRight;
    cross += a * b; varLeft += a * a; varRight += b * b;
  }
  return varLeft > 1e-6 && varRight > 1e-6 ? cross / Math.sqrt(varLeft * varRight) : 0;
}

export interface SpeakerEchoVerdict {
  echo: boolean;
  correlation: number;
  /** Share of the utterance during which the speakers were playing. */
  speakerActiveShare: number;
  lagMs: number;
}

/**
 * mic: the utterance's loudness curve. speaker: the speakers' curve on the same frame grid,
 * starting `maxLagMs` before the utterance and ending `-minLagMs` after it (missing = null).
 */
export function judgeSpeakerEcho(mic: ArrayLike<number>, speaker: ArrayLike<number> | null, rules = SPEAKER_ECHO): SpeakerEchoVerdict {
  const none = { correlation: 0, echo: false, lagMs: 0, speakerActiveShare: 0 };
  if (!speaker || mic.length < 10) return none;
  const lead = Math.round(rules.maxLagMs / rules.frameMs);
  const lagMin = Math.round(rules.minLagMs / rules.frameMs);
  // Is the speaker playing during the utterance at all? (lag 0 window)
  let active = 0;
  for (let index = 0; index < mic.length; index += 1) if ((speaker[index + lead] ?? rules.floorDb) > rules.speakerActiveDb) active += 1;
  const speakerActiveShare = active / mic.length;
  if (speakerActiveShare < rules.minSpeakerActiveShare) return { ...none, speakerActiveShare };
  let best = -1; let bestLag = 0;
  for (let lag = lagMin; lag <= lead; lag += 1) {
    const offset = lead - lag;
    if (offset < 0 || offset + mic.length > speaker.length) continue;
    const correlation = pearson(mic, speaker, offset, mic.length);
    if (correlation > best) { best = correlation; bestLag = lag; }
  }
  return { correlation: best, echo: best >= rules.minCorrelation, lagMs: bestLag * rules.frameMs, speakerActiveShare };
}

/** One stamped loudness value: `at` = real time (ms) of the end of its frame. */
export interface LoudnessFrame { at: number; db: number }

/**
 * The speakers' loudness on a `frameMs` grid from `startMs` for `count` frames, from stamped
 * frames (oldest first). A grid point no frame covers (a gap: the capture stalled or was
 * reopened) is silence, never the last loud value carried forward. Null when the frames do not
 * reach the window at all (not following the speakers then).
 */
export function loudnessOnGrid(frames: readonly LoudnessFrame[], startMs: number, count: number, rules = SPEAKER_ECHO): Float32Array | null {
  if (!frames.length || count <= 0) return null;
  const step = rules.frameMs;
  if (frames[0].at > startMs + step || frames[frames.length - 1].at < startMs + (count - 1) * step - 300) return null;
  const curve = new Float32Array(count);
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    const at = startMs + index * step;
    // The frame covering `at` is the first one ending at or after it, if it started before it.
    while (cursor < frames.length && frames[cursor].at < at) cursor += 1;
    const frame = frames[cursor];
    curve[index] = frame && frame.at - step <= at ? frame.db : rules.floorDb;
  }
  return curve;
}
