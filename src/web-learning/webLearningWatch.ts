import { desktopPetShellRuntime } from '../desktopShellRuntime';
import { look } from '../live-watch/liveWatchEyes';
import type { PetConfig } from '../types';
import { costOfUsage } from './webLearningRules';
import { webLearningStore } from './webLearningStore';

// Watching one video in her own browser while she learns (2026-11-20, user: YouTube is fine):
// muted (the user hears nothing), 1.5× speed, subtitles on; she reads the subtitle lines as they
// show and looks at a frame every ~20 s of video. Ads are skipped when the button appears.

export const WATCH_LIMITS = {
  /** Wall time for one video. */
  maxMs: 150_000,
  checkEveryMs: 1000,
  /** Video seconds between two looks, and how many looks at most. */
  lookEverySeconds: 20,
  maxLooks: 8,
  speed: 1.5,
  /** How long to wait for the page's video to appear. */
  findVideoMs: 15_000,
  captionChars: 3000,
} as const;

// A picture description: about this many tokens in and out (counted on the high side).
const LOOK_COST = costOfUsage({ completionTokens: 150, promptTokens: 1500 });

interface VideoState { ad?: boolean; captions?: string; currentTime?: number; duration?: number; ended?: boolean; found?: boolean; paused?: boolean; title?: string }

type Control = (request: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

/** Adds a subtitle line unless it is the one already there (or a longer form of the last one). */
export function appendCaption(lines: string[], next: string) {
  const text = next.replace(/\s+/gu, ' ').trim();
  if (!text) return lines;
  const last = lines.at(-1) ?? '';
  if (text === last || last.includes(text)) return lines;
  if (text.startsWith(last) && last) return [...lines.slice(0, -1), text];
  return [...lines, text];
}

export function formatWatchReport(input: { captions: string[]; duration: number; looks: Array<{ at: number; text: string }>; title: string; watchedSeconds: number }) {
  const minutes = input.duration ? `${Math.floor(input.duration / 60)} 分 ${input.duration % 60} 秒` : '时长不明';
  const subtitles = input.captions.join(' ').slice(0, WATCH_LIMITS.captionChars);
  return [
    `视频《${input.title || '（没有标题）'}》，${minutes}；静音、${WATCH_LIMITS.speed} 倍速看了前 ${Math.round(input.watchedSeconds)} 秒。`,
    subtitles ? `字幕（自动生成的可能有错字）：${subtitles}` : '这个视频没有可读的字幕（可能没开字幕或没人说话），只能看画面。',
    input.looks.length ? `画面：\n${input.looks.map((item) => `（第 ${Math.round(item.at)} 秒）${item.text}`).join('\n')}` : '没截到画面。',
  ].join('\n');
}

export async function watchVideo(options: { config: () => PetConfig; report?: (note: string) => void; signal: AbortSignal; url: string }) {
  const settings = options.config().settings;
  const control: Control = (request) => desktopPetShellRuntime.controlBrowser({ ...request, settings }) as Promise<Record<string, unknown> | null>;
  const opened = await control({ action: 'open_url', forceOpen: true, url: options.url });
  if (opened && opened.ok === false) return `打不开这个视频页：${String(opened.error ?? '')}`;
  const wait = (ms: number) => new Promise((resolve) => { window.setTimeout(resolve, ms); });
  const state = async () => ((await control({ action: 'video_state' }))?.video ?? {}) as VideoState;
  let current: VideoState = {};
  for (const started = Date.now(); Date.now() - started < WATCH_LIMITS.findVideoMs; await wait(1000)) {
    if (options.signal.aborted) return '中途停了。';
    current = await state();
    if (current.found) break;
  }
  if (!current.found) return '这个页面上没有找到能播放的视频（可能要登录，或者不是视频页）。';
  await control({ action: 'video_control', op: 'mute_play' });
  await control({ action: 'video_control', op: 'subtitles_on' });
  await control({ action: 'video_control', op: 'rate', rate: WATCH_LIMITS.speed });
  options.report?.(`看视频：${current.title || options.url}`);
  let captions: string[] = [];
  const looks: Array<{ at: number; text: string }> = [];
  let nextLookAt = 3;
  let previous = '';
  const startedAt = Date.now();
  while (Date.now() - startedAt < WATCH_LIMITS.maxMs && !options.signal.aborted) {
    await wait(WATCH_LIMITS.checkEveryMs);
    current = await state();
    if (!current.found || current.ended) break;
    if (current.ad) { await control({ action: 'video_control', op: 'skip_ad' }); continue; }
    if (current.paused) await control({ action: 'video_control', op: 'mute_play' });
    if (current.captions) captions = appendCaption(captions, current.captions);
    const at = current.currentTime ?? 0;
    if (at >= nextLookAt && looks.length < WATCH_LIMITS.maxLooks && webLearningStore.leftToday() > LOOK_COST) {
      nextLookAt = at + WATCH_LIMITS.lookEverySeconds;
      const frame = await control({ action: 'video_frame', maxSide: 960 });
      if (typeof frame?.imageDataUrl === 'string') {
        try {
          const text = await look(options.config(), frame.imageDataUrl, previous, current.title ?? '');
          webLearningStore.addSpend(LOOK_COST);
          if (text) { previous = text; looks.push({ at, text }); }
        } catch { /* one missed picture is fine */ }
      }
    }
  }
  await control({ action: 'video_control', op: 'pause' });
  return formatWatchReport({ captions, duration: current.duration ?? 0, looks, title: current.title ?? '', watchedSeconds: current.currentTime ?? 0 });
}
