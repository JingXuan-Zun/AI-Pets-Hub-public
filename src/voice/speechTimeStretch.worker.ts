// Runs the speed change (pitch kept) off the main window: a 30 s line used to freeze it for ~2 s.
import { timeStretchChannels } from './speechTimeStretch';

type StretchRequest = { id: number; channels: Float32Array[]; sampleRate: number; rate: number };

self.onmessage = (event: MessageEvent<StretchRequest>) => {
  const { id, channels, sampleRate, rate } = event.data;
  try {
    const stretched = timeStretchChannels(channels, sampleRate, rate);
    (self as unknown as Worker).postMessage({ id, channels: stretched }, stretched.map((channel) => channel.buffer));
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: String(error) });
  }
};
