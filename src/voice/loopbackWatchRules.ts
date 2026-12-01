// When does a system-sound (Windows loopback) capture need reopening? Pure, for tests.
//
// What we saw in Electron here (12-01): while nothing plays, the audio callbacks keep coming with
// zeros, because the AudioContext's own clock drives them, not the captured sound. So a stalled
// loopback looks exactly like silence from the samples. The track's own counter
// (`track.stats.deliveredFramesDuration`) does tell them apart: it keeps growing in silence and
// stops when the capture stalls. Lesson from dsh-watch-along (ADR 0003): self-check every few
// seconds, reopen after ~8 s without data, and follow the default output device (switching to
// headphones otherwise silently keeps listening to the old speakers).

export const LOOPBACK_WATCH = {
  /** How often the capture checks itself. */
  checkEveryMs: 2000,
  /** No new data (or no callbacks) for this long = stalled. */
  stallMs: 8000,
  /** A muted track for this long = stalled. */
  mutedMs: 8000,
  /** Waits between reopen attempts in a row (the last one repeats). */
  reopenDelaysMs: [1000, 3000, 10_000, 30_000],
  /** Healthy this long after a reopen = the attempt count starts over. */
  healthyResetMs: 60_000,
} as const;

export type LoopbackProblem = 'track-ended' | 'no-callbacks' | 'no-data' | 'muted' | 'device-changed';

export interface LoopbackSnapshot {
  /** Real time (epoch ms). */
  now: number;
  /** Last audio callback (epoch ms), 0 before the first one. */
  lastCallbackAt: number;
  /** track.stats.deliveredFramesDuration (ms), null where the browser has no track stats. */
  deliveredMs: number | null;
  ended: boolean;
  muted: boolean;
  /** Label of the default output device now, null when unknown. */
  defaultOutput: string | null;
}

/** One check per opened stream: call `check` every few seconds, reopen on a problem. */
export function createLoopbackStallCheck(openedAt: number, rules = LOOPBACK_WATCH) {
  let lastDelivered: number | null = null;
  let deliveredGrewAt = openedAt;
  let mutedSince: number | null = null;
  let output: string | null | undefined;
  return {
    check(snapshot: LoopbackSnapshot): LoopbackProblem | null {
      const { now } = snapshot;
      if (snapshot.ended) return 'track-ended';
      if (snapshot.defaultOutput !== null) {
        if (output === undefined || output === null) output = snapshot.defaultOutput;
        else if (output !== snapshot.defaultOutput) return 'device-changed';
      }
      if (now - Math.max(openedAt, snapshot.lastCallbackAt) >= rules.stallMs) return 'no-callbacks';
      if (snapshot.deliveredMs !== null) {
        if (lastDelivered === null || snapshot.deliveredMs > lastDelivered) { lastDelivered = snapshot.deliveredMs; deliveredGrewAt = now; }
        else if (now - deliveredGrewAt >= rules.stallMs) return 'no-data';
      }
      if (snapshot.muted) {
        mutedSince ??= now;
        if (now - mutedSince >= rules.mutedMs) return 'muted';
      } else {
        mutedSince = null;
      }
      return null;
    },
  };
}

/** How long to wait before reopen attempt number `attempt` (1 = the first after a problem). */
export function reopenDelayMs(attempt: number, rules = LOOPBACK_WATCH) {
  const delays = rules.reopenDelaysMs;
  return delays[Math.min(delays.length, Math.max(1, attempt)) - 1];
}

export const LOOPBACK_PROBLEM_TEXT: Record<LoopbackProblem, string> = {
  'device-changed': '默认播放设备换了',
  'muted': '系统声音轨道一直静音',
  'no-callbacks': '音频回调停了',
  'no-data': '系统声音停止送数据（卡住了）',
  'track-ended': '系统声音轨道结束了',
};

/**
 * Real times of samples kept in a buffer that may have gaps (the capture reopened): each block's
 * end is remembered with the real time it arrived, so a time is never worked out by counting
 * samples back from now (silence or a stall may deliver nothing, and counting drifts).
 */
export function createSampleTimeline(sampleRate: number) {
  let marks: Array<{ end: number; at: number }> = [];
  return {
    /** A block ended at buffer position `end` at real time `at`. */
    add(end: number, at: number) { marks.push({ end, at }); },
    /** Real time of buffer position `sample`; `fallback` when nothing is known. */
    timeOf(sample: number, fallback: number) {
      const mark = marks.find((item) => item.end >= sample);
      return mark ? mark.at - ((mark.end - sample) / sampleRate) * 1000 : fallback;
    },
    /** The first `count` samples were dropped from the buffer. */
    drop(count: number) {
      marks = marks.filter((mark) => mark.end > count).map((mark) => ({ end: mark.end - count, at: mark.at }));
    },
  };
}
