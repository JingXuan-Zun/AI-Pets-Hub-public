// System-sound capture self-check (12-01): when a loopback capture must reopen, and that gaps are
// silence with real-time stamps (lesson from dsh-watch-along ADR 0003).
import assert from 'node:assert/strict';
import { createLoopbackStallCheck, createSampleTimeline, LOOPBACK_WATCH, reopenDelayMs, type LoopbackSnapshot } from '../src/voice/loopbackWatchRules';
import { loudnessOnGrid, SPEAKER_ECHO } from '../src/voice/speakerEchoRules';

let checks = 0;
const check = (condition: boolean, label: string) => { assert.ok(condition, label); checks += 1; };
const T0 = 1_764_000_000_000;
const snap = (now: number, more: Partial<LoopbackSnapshot> = {}): LoopbackSnapshot => ({
  now, lastCallbackAt: now - 60, deliveredMs: (now - T0), ended: false, muted: false, defaultOutput: 'Speakers', ...more,
});

// Healthy silence: callbacks keep coming with zeros and the track keeps delivering frames.
{
  const watch = createLoopbackStallCheck(T0);
  let problem = null;
  for (let at = T0 + 2000; at <= T0 + 60_000 && !problem; at += 2000) problem = watch.check(snap(at));
  check(problem === null, 'a minute of silence that still delivers frames is healthy');
}
// Stall: callbacks still come (the AudioContext clock drives them) but no new frames.
{
  const watch = createLoopbackStallCheck(T0);
  const results = [];
  for (let at = T0 + 2000; at <= T0 + 20_000; at += 2000) results.push(watch.check(snap(at, { deliveredMs: Math.min(at - T0, 4000) })));
  const first = results.findIndex((item) => item !== null);
  check(results[first] === 'no-data', 'frames stop growing → no-data');
  check(first * 2000 + 2000 >= 4000 + LOOPBACK_WATCH.stallMs && first * 2000 + 2000 <= 4000 + LOOPBACK_WATCH.stallMs + LOOPBACK_WATCH.checkEveryMs, 'noticed about stallMs after the last frame');
}
// No track stats (older browser): only the callbacks are watched.
{
  const watch = createLoopbackStallCheck(T0);
  check(watch.check(snap(T0 + 4000, { deliveredMs: null })) === null, 'no stats is not a problem by itself');
  check(watch.check(snap(T0 + 12_000, { deliveredMs: null, lastCallbackAt: T0 + 3000 })) === 'no-callbacks', 'callbacks stopped 9 s ago → no-callbacks');
  check(createLoopbackStallCheck(T0).check(snap(T0 + 9000, { deliveredMs: null, lastCallbackAt: 0 })) === 'no-callbacks', 'never a callback → no-callbacks');
}
// Track ended, muted, device changed.
{
  check(createLoopbackStallCheck(T0).check(snap(T0 + 2000, { ended: true })) === 'track-ended', 'ended track → reopen at once');
  const watch = createLoopbackStallCheck(T0);
  check(watch.check(snap(T0 + 2000, { muted: true })) === null, 'a short mute is fine');
  check(watch.check(snap(T0 + 4000, { muted: false })) === null, 'unmuted again');
  check(watch.check(snap(T0 + 6000, { muted: true })) === null && watch.check(snap(T0 + 15_000, { muted: true })) === 'muted', 'muted for stallMs → reopen');
  const device = createLoopbackStallCheck(T0);
  check(device.check(snap(T0 + 2000)) === null, 'first output label is remembered');
  check(device.check(snap(T0 + 4000, { defaultOutput: null })) === null, 'unknown label is not a change');
  check(device.check(snap(T0 + 6000, { defaultOutput: 'Headphones' })) === 'device-changed', 'switching to headphones → reopen');
}
// Reopen waits grow and stop growing.
check(reopenDelayMs(1) === 1000 && reopenDelayMs(2) === 3000 && reopenDelayMs(4) === 30_000 && reopenDelayMs(9) === 30_000, 'backoff 1 s, 3 s, 10 s, then 30 s');

// Timeline: real times survive a gap and dropping the start of the buffer.
{
  const RATE = 16_000;
  const timeline = createSampleTimeline(RATE);
  timeline.add(4096, T0 + 256);            // block 1 arrived
  timeline.add(8192, T0 + 512);            // block 2
  timeline.add(12_288, T0 + 30_512);       // after a 30 s stall + reopen
  check(Math.abs(timeline.timeOf(8192, 0) - (T0 + 512)) < 1e-6, 'end of block 2 at its arrival');
  check(Math.abs(timeline.timeOf(10_240, 0) - (T0 + 30_512 - 128)) < 1e-6, 'inside the block after the gap: real time, not sample count');
  check(timeline.timeOf(20_000, 42) === 42, 'beyond the buffer → fallback');
  timeline.drop(4096);
  check(Math.abs(timeline.timeOf(4096, 0) - (T0 + 512)) < 1e-6, 'after dropping a block the rest keeps its times');
}

// Speaker loudness on a grid: a gap is silence, not the last loud value carried forward.
{
  const step = SPEAKER_ECHO.frameMs;
  const frames = [];
  for (let at = T0 + step; at <= T0 + 1000; at += step) frames.push({ at, db: -20 });          // loud first second
  for (let at = T0 + 3000 + step; at <= T0 + 4000; at += step) frames.push({ at, db: -60 });   // quiet after a 2 s gap
  const curve = loudnessOnGrid(frames, T0 + step, 4000 / step - 1)!;
  check(curve !== null, 'covered window gives a curve');
  check(curve[10] === -20, 'loud part kept');
  check(curve[(2000 - step) / step] === SPEAKER_ECHO.floorDb, 'inside the gap → silence (floor), not -20');
  check(curve[(3500 - step) / step] === -60, 'after the gap the new values');
  check(loudnessOnGrid(frames, T0 + 10_000, 50) === null, 'a window after all data → not covered');
  check(loudnessOnGrid([], T0, 10) === null, 'no frames → null');
}
console.log(`loopback watch smoke ok (${checks} checks)`);
