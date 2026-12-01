import { openLoopbackCapture } from './loopbackCapture';
import { loudnessCurve, loudnessOnGrid, SPEAKER_ECHO, type LoudnessFrame } from './speakerEchoRules';

// Follows how loud the speakers are (Windows system-sound loopback, the same source watch-along
// listens to) while a microphone listener is open, so an utterance can be checked against it
// (speakerEchoRules.ts). Only one loudness value per 20 ms is kept, for the last 20 seconds;
// the sound itself is never stored, recognized or sent. Shared by every listener (ref-counted).
// Stamps are real time (realNowMs); the capture reopens itself when it stalls (loopbackCapture.ts).

const RATE = 16_000;
const KEEP_MS = 20_000;
const BUFFER = 1024;

let users = 0;
let starting: Promise<boolean> | null = null;
let stopCurrent: (() => void) | null = null;
let frames: LoudnessFrame[] = [];
let available = false;

async function open(): Promise<boolean> {
  const frameSamples = Math.round((RATE * SPEAKER_ECHO.frameMs) / 1000);
  let pending = new Float32Array(0);
  const capture = await openLoopbackCapture({
    who: '语音聊天（分辨扬声器的声音）',
    sampleRate: RATE,
    bufferSize: BUFFER,
    onSamples(input, endAt) {
      const joined = new Float32Array(pending.length + input.length);
      joined.set(pending); joined.set(input, pending.length);
      const curve = loudnessCurve(joined, RATE);
      // The last sample of `joined` is `endAt`; each frame is stamped with its end time.
      const used = curve.length * frameSamples;
      for (let index = 0; index < curve.length; index += 1) {
        const samplesAfter = joined.length - (index + 1) * frameSamples;
        frames.push({ at: endAt - (samplesAfter / RATE) * 1000, db: curve[index] });
      }
      pending = joined.slice(used);
      const cutoff = endAt - KEEP_MS;
      if (frames.length && frames[0].at < cutoff) frames = frames.filter((frame) => frame.at >= cutoff);
    },
    // Leftover samples from before the gap would be stamped as if they were just heard.
    onReopened() { pending = new Float32Array(0); },
  });
  if (!capture) return false;
  stopCurrent = () => {
    capture.stop();
    frames = [];
  };
  return true;
}

/** Starts following the speakers (or joins). Resolves false when system sound is unavailable. */
export async function acquireSpeakerSoundMonitor() {
  users += 1;
  if (available) return true;
  starting ??= open().then((ok) => { available = ok; return ok; });
  const ok = await starting;
  if (!ok) starting = null;
  return ok;
}

export function releaseSpeakerSoundMonitor() {
  users = Math.max(0, users - 1);
  if (users || !available) return;
  stopCurrent?.();
  stopCurrent = null;
  available = false;
  starting = null;
}

/**
 * The speakers' loudness on a 20 ms grid from `startMs` (realNowMs time) for `count` frames;
 * null when not following them or when that time is not covered. Gaps count as silence.
 */
export function speakerLoudness(startMs: number, count: number): Float32Array | null {
  if (!available) return null;
  return loudnessOnGrid(frames, startMs, count);
}
