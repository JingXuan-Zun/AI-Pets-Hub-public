import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { computerControl } from '../platform-capabilities/computerControlTypes';
import { createDesktopSourceStream } from '../services/desktopCapture';

// Records the screen or one window into a video file ("把屏幕录下来", 12-25), with what the computer
// plays, not the microphone. Stays on this computer; ends by itself after the time agreed.

const FORMATS = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.640033,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
const PIECE_MS = 2000;
const VIDEO_BITS = 8_000_000;
const FRAMES = 30;

export interface FinishedRecording { error?: string; ok: boolean; path?: string; seconds?: number; sizeBytes?: number }
interface ActiveRecording { finish: (why: string) => Promise<FinishedRecording>; label: string; startedAt: number; until: number }

let active: ActiveRecording | null = null;
/** The last one, when it ended by itself: "停止录屏" a minute later still gets its file. */
let ended: FinishedRecording | null = null;

export const pickRecordingFormat = (supported: (type: string) => boolean) => FORMATS.find(supported) ?? '';

export function recordingState() {
  return active ? { label: active.label, leftMinutes: Math.max(1, Math.round((active.until - Date.now()) / 60_000)), seconds: Math.round((Date.now() - active.startedAt) / 1000) } : null;
}

async function computerSound() {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    stream.getVideoTracks().forEach((track) => track.stop());
    return stream.getAudioTracks()[0] ?? null;
  } catch {
    return null;
  }
}

export async function startScreenRecording(options: { label: string; minutes: number; sound: boolean; sourceId: string }): Promise<{ error?: string; ok: boolean; withSound?: boolean }> {
  if (active) return { error: '已经在录了。', ok: false };
  ended = null;
  const type = pickRecordingFormat((candidate) => MediaRecorder.isTypeSupported(candidate));
  const picture = await createDesktopSourceStream(options.sourceId);
  await picture.getVideoTracks()[0]?.applyConstraints({ frameRate: { max: FRAMES } }).catch(() => undefined);
  const sound = options.sound ? await computerSound() : null;
  const tracks = [...picture.getVideoTracks(), ...(sound ? [sound] : [])];
  const release = () => tracks.forEach((track) => track.stop());
  const file = await computerControl({ action: 'start', extension: type.includes('mp4') ? 'mp4' : 'webm', kind: 'recording' });
  if (!file.ok || !file.id) { release(); return { error: file.error ?? '建不了录像文件。', ok: false }; }

  const id = file.id;
  const recorder = new MediaRecorder(new MediaStream(tracks), { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: VIDEO_BITS });
  let writing: Promise<unknown> = Promise.resolve();
  let problem = '';
  let finishing: Promise<FinishedRecording> | null = null;
  const startedAt = Date.now();
  const finish = (why: string) => finishing ??= (async () => {
    globalThis.clearTimeout(limit);
    if (recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => { recorder.addEventListener('stop', () => resolve(), { once: true }); recorder.stop(); });
    }
    release();
    await writing;
    const saved = await computerControl({ action: 'finish', id, kind: 'recording' });
    active = null;
    pushFrontendRuntimeLog('screen-recording', 'finished', { ok: saved.ok, problem, seconds: Math.round((Date.now() - startedAt) / 1000), why });
    ended = { ...(problem && !saved.ok ? { error: problem } : {}), ...(saved.error ? { error: saved.error } : {}), ok: saved.ok, path: saved.path, seconds: Math.round((Date.now() - startedAt) / 1000), sizeBytes: saved.sizeBytes };
    return ended;
  })();
  recorder.addEventListener('dataavailable', (event) => {
    if (!event.data.size) return;
    writing = writing.then(async () => {
      const result = await computerControl({ action: 'append', id, kind: 'recording', piece: new Uint8Array(await event.data.arrayBuffer()) });
      if (!result.ok && !problem) { problem = result.error ?? '写不进去'; void finish('write failed'); }
    }).catch((error) => pushFrontendRuntimeError('screen-recording', 'writing failed', error));
  });
  // The recorded window was closed, or the screen went away: keep what there is.
  picture.getVideoTracks()[0]?.addEventListener('ended', () => void finish('source ended'), { once: true });
  const limit = globalThis.setTimeout(() => void finish('time is up'), options.minutes * 60_000);
  recorder.start(PIECE_MS);
  active = { finish, label: options.label, startedAt, until: startedAt + options.minutes * 60_000 };
  pushFrontendRuntimeLog('screen-recording', 'started', { minutes: options.minutes, sound: Boolean(sound), type });
  return { ok: true, withSound: Boolean(sound) };
}

export async function stopScreenRecording(): Promise<FinishedRecording | null> {
  if (active) return active.finish('asked');
  const last = ended;
  ended = null;
  return last;
}
