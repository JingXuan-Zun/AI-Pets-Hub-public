// A voice clip that is sent elsewhere (our phone app) at the character's own speaking speed. On the
// computer the player stretches it; a file has to be stretched before it leaves.
import { isSpeechRateUnchanged } from './speechTimeStretch';
import { timeStretchAudioBufferAsync } from './speechTimeStretchAsync';

/** 16-bit PCM WAV. */
export function encodeWav(channels: Float32Array[], sampleRate: number) {
  const count = Math.max(1, channels.length);
  const frames = channels[0]?.length ?? 0;
  const view = new DataView(new ArrayBuffer(44 + frames * count * 2));
  const tag = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, 36 + frames * count * 2, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, frames * count * 2, true);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < count; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
      view.setInt16(44 + (frame * count + channel) * 2, Math.round(sample * 32767), true);
    }
  }
  return view.buffer;
}

/** The clip at this speed; unchanged when the speed is normal or it cannot be decoded. */
export async function wavAtSpeechRate(clip: Blob, rate: number): Promise<Blob> {
  if (isSpeechRateUnchanged(rate) || typeof OfflineAudioContext === 'undefined') return clip;
  try {
    const data = await clip.arrayBuffer();
    const sampleRate = new DataView(data).getUint32(24, true);
    const decoded = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(data);
    const stretched = await timeStretchAudioBufferAsync(decoded, rate);
    const channels = Array.from({ length: stretched.numberOfChannels }, (_, index) => stretched.getChannelData(index));
    return new Blob([encodeWav(channels, stretched.sampleRate)], { type: 'audio/wav' });
  } catch {
    return clip;
  }
}
