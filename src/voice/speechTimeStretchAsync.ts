// The speed change for a whole line, done in a background worker so the pet and chat stay smooth.
// Falls back to doing it here when workers are unavailable (tests, a worker that failed to load).
import { isSpeechRateUnchanged, timeStretchAudioBuffer } from './speechTimeStretch';

type Pending = { resolve: (channels: Float32Array[]) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 0;
const pending = new Map<number, Pending>();

function getWorker() {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./speechTimeStretch.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ id: number; channels?: Float32Array[]; error?: string }>) => {
      const request = pending.get(event.data.id);
      if (!request) return;
      pending.delete(event.data.id);
      if (event.data.channels) request.resolve(event.data.channels);
      else request.reject(new Error(event.data.error ?? 'time-stretch worker failed'));
    };
    worker.onerror = () => {
      workerBroken = true;
      worker?.terminate();
      worker = null;
      for (const request of pending.values()) request.reject(new Error('time-stretch worker crashed'));
      pending.clear();
    };
    return worker;
  } catch {
    workerBroken = true;
    return null;
  }
}

/** Same as timeStretchAudioBuffer, without blocking the window. */
export async function timeStretchAudioBufferAsync(buffer: AudioBuffer, rate: number): Promise<AudioBuffer> {
  if (isSpeechRateUnchanged(rate) || typeof AudioBuffer === 'undefined') return buffer;
  const target = getWorker();
  if (!target) return timeStretchAudioBuffer(buffer, rate);
  // Copies: the decoded buffer stays usable here (other speeds, replays) after the transfer.
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
  try {
    const stretched = await new Promise<Float32Array[]>((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      target.postMessage({ id, channels, sampleRate: buffer.sampleRate, rate }, channels.map((channel) => channel.buffer));
    });
    const result = new AudioBuffer({ length: stretched[0].length, numberOfChannels: stretched.length, sampleRate: buffer.sampleRate });
    stretched.forEach((channel, c) => result.copyToChannel(channel, c));
    return result;
  } catch {
    return timeStretchAudioBuffer(buffer, rate);
  }
}
