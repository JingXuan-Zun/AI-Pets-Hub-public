import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { createLoopbackStallCheck, LOOPBACK_PROBLEM_TEXT, LOOPBACK_WATCH, reopenDelayMs, type LoopbackProblem } from './loopbackWatchRules';

// The system sound (what the speakers play, Windows loopback via getDisplayMedia; electron/main.cjs
// answers with audio: 'loopback') as a self-healing capture: it checks itself every 2 s and reopens
// when the sound stalls, the track ends or mutes, or the default output device changes
// (loopbackWatchRules.ts). Used by watch-along's ears and by the speaker monitor of voice chat.

/** Real time in epoch ms, but never jumping (performance clock). Every loopback stamp uses this. */
export function realNowMs() {
  return performance.timeOrigin + performance.now();
}

export interface LoopbackCapture { stop: () => void }

export interface LoopbackCaptureOptions {
  /** Who listens, for the runtime log (e.g. "一起看"). */
  who: string;
  sampleRate: number;
  bufferSize: number;
  /** One block of mono samples; `endAt` = real time (realNowMs) of its last sample. */
  onSamples: (samples: Float32Array, endAt: number) => void;
  /** The stream was reopened: there is a gap before the next samples. */
  onReopened?: (problem: LoopbackProblem) => void;
}

interface OpenStream { track: MediaStreamTrack; lastCallbackAt: () => number; openedAt: number; close: () => void }

async function openStream(options: LoopbackCaptureOptions): Promise<OpenStream | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  } catch {
    return null;
  }
  stream.getVideoTracks().forEach((track) => track.stop());
  const track = stream.getAudioTracks()[0];
  if (!track) {
    stream.getTracks().forEach((item) => item.stop());
    return null;
  }
  const context = new AudioContext({ sampleRate: options.sampleRate });
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(options.bufferSize, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0; // keeps the graph running without playing the sound twice
  let lastCallbackAt = 0;
  processor.onaudioprocess = (event) => {
    lastCallbackAt = realNowMs();
    options.onSamples(event.inputBuffer.getChannelData(0), lastCallbackAt);
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  return {
    track,
    openedAt: realNowMs(),
    lastCallbackAt: () => lastCallbackAt,
    close() {
      processor.onaudioprocess = null;
      try { processor.disconnect(); source.disconnect(); mute.disconnect(); } catch { /* already */ }
      stream.getTracks().forEach((item) => item.stop());
      void context.close().catch(() => undefined);
    },
  };
}

async function defaultOutputLabel(): Promise<string | null> {
  try {
    const outputs = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audiooutput');
    const current = outputs.find((device) => device.deviceId === 'default');
    return current ? current.label || current.groupId || null : null;
  } catch {
    return null;
  }
}

function deliveredMs(track: MediaStreamTrack): number | null {
  const stats = (track as MediaStreamTrack & { stats?: { deliveredFramesDuration?: number } }).stats;
  const value = stats?.deliveredFramesDuration;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Opens the system sound and keeps it alive. Null when it cannot be opened at all. */
export async function openLoopbackCapture(options: LoopbackCaptureOptions): Promise<LoopbackCapture | null> {
  let current = await openStream(options);
  if (!current) return null;
  let stopped = false;
  let checking = false;
  let attempts = 0;
  let healthySince = current.openedAt;
  let checker = createLoopbackStallCheck(current.openedAt);

  const reopen = async (problem: LoopbackProblem) => {
    current?.close();
    current = null;
    while (!stopped && !current) {
      attempts += 1;
      await new Promise((resolve) => window.setTimeout(resolve, reopenDelayMs(attempts)));
      if (stopped) return;
      current = await openStream(options);
      pushFrontendRuntimeLog('系统声音', current
        ? `${options.who}：${LOOPBACK_PROBLEM_TEXT[problem]}，已重新打开系统声音`
        : `${options.who}：${LOOPBACK_PROBLEM_TEXT[problem]}，重新打开系统声音失败，稍后再试`, { problem, attempt: attempts });
    }
    if (stopped) { current?.close(); current = null; return; }
    if (!current) return;
    healthySince = current.openedAt;
    checker = createLoopbackStallCheck(current.openedAt);
    options.onReopened?.(problem);
  };

  const check = async () => {
    if (stopped || checking || !current) return;
    checking = true;
    try {
      const output = await defaultOutputLabel();
      if (stopped || !current) return;
      const now = realNowMs();
      const problem = checker.check({
        now,
        lastCallbackAt: current.lastCallbackAt(),
        deliveredMs: deliveredMs(current.track),
        ended: current.track.readyState === 'ended',
        muted: current.track.muted,
        defaultOutput: output,
      });
      if (problem) {
        await reopen(problem);
      } else if (attempts && now - healthySince >= LOOPBACK_WATCH.healthyResetMs) {
        attempts = 0;
      }
    } finally {
      checking = false;
    }
  };
  const timer = window.setInterval(() => { void check(); }, LOOPBACK_WATCH.checkEveryMs);
  // A device change is checked at once instead of waiting for the next tick.
  const onDeviceChange = () => { window.setTimeout(() => { void check(); }, 500); };
  navigator.mediaDevices.addEventListener?.('devicechange', onDeviceChange);

  return {
    stop() {
      stopped = true;
      window.clearInterval(timer);
      navigator.mediaDevices.removeEventListener?.('devicechange', onDeviceChange);
      current?.close();
      current = null;
    },
  };
}
