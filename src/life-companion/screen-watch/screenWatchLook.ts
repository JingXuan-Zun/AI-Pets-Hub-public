import { summarizeAgentVisualSnapshot } from '../../services/agentVisualSnapshotService';
import type { PetConfig } from '../../types';
import type { LifeCompanionActivity } from './lifeCompanionActivity';
import { captureScreenWatchFrame, type ScreenWatchActiveWindow } from './screenWatchCapture';
import { greyThumbFromDataUrl, isFrameUnchanged } from './screenWatchChange';
import { postCompanionLine, requestWatchComment } from './screenWatchComment';

const LOOK_QUESTION = '用户正在电脑上做什么？用两三句话概括屏幕上的主要内容和用户可能在进行的事，便于桌宠自然地陪聊；不要逐字抄录隐私信息。';

/** The desktop recognizer answers in JSON; keep the readable parts for the tooltip and the comment prompt. */
export function readableScreenWatchSummary(raw: string) {
  const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
  try {
    const parsed = start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown> : null;
    // Only the summary: other fields (e.g. primaryAction) are agent hints like "无需点击".
    if (typeof parsed?.summary === 'string' && parsed.summary.trim()) return parsed.summary.trim();
  } catch { /* plain text answer */ }
  return raw.trim();
}

export type ScreenWatchLookResult =
  | { status: 'commented' | 'quiet'; summary: string; thumb: Uint8Array | null }
  /** Same picture as the last look: no vision call. */
  | { status: 'unchanged' }
  /** The window in front could not be captured by itself. */
  | { status: 'no-frame' }
  /** The user disconnected while this look was running: nothing of it is used. */
  | { status: 'stopped' }
  | { status: 'vision-off'; message: string };

const LOOK_STEPS = {
  capture: captureScreenWatchFrame,
  comment: requestWatchComment,
  post: postCompanionLine,
  recognize: summarizeAgentVisualSnapshot,
  thumb: greyThumbFromDataUrl,
};

/** One look: capture the window in front, recognize it, and maybe say something about it. */
export async function runScreenWatchLook(options: {
  activity: LifeCompanionActivity | null;
  activeWindow: ScreenWatchActiveWindow;
  /** Asked again right before she thinks of a remark and before she says it: a look takes seconds. */
  mayComment: () => boolean;
  config: PetConfig;
  /** Aborted when the user disconnects; checked before every step that sends or says something. */
  signal: AbortSignal;
  /** The last look's thumbnail: when given and the picture barely changed, nothing is called. */
  skipIfSameAs?: Uint8Array | null;
  /** Replaced in tests. */
  steps?: typeof LOOK_STEPS;
}): Promise<ScreenWatchLookResult> {
  const { signal, steps = LOOK_STEPS } = options;
  const frame = await steps.capture(options.activeWindow);
  if (signal.aborted) return { status: 'stopped' };
  if (!frame) return { status: 'no-frame' };
  const thumb = await steps.thumb(frame.imageDataUrl);
  if (options.skipIfSameAs && isFrameUnchanged(thumb, options.skipIfSameAs)) return { status: 'unchanged' };
  if (signal.aborted) return { status: 'stopped' };
  let summary: string;
  try {
    summary = readableScreenWatchSummary(await steps.recognize({
      imageDataUrl: frame.imageDataUrl,
      promptMode: 'desktop',
      question: LOOK_QUESTION,
      settings: options.config.settings,
      signal,
      sourceLabel: frame.sourceLabel,
    }));
  } catch (error) {
    if (signal.aborted) return { status: 'stopped' };
    const message = error instanceof Error ? error.message : String(error);
    if (/vision model is disabled/iu.test(message)) return { status: 'vision-off', message };
    throw error;
  }
  if (signal.aborted) return { status: 'stopped' };
  if (!options.mayComment()) return { status: 'quiet', summary, thumb };
  let comment: string | null;
  try {
    comment = await steps.comment(options.config, summary, options.activity, signal);
  } catch (error) {
    if (signal.aborted) return { status: 'stopped' };
    throw error;
  }
  if (signal.aborted) return { status: 'stopped' };
  return comment && options.mayComment() && steps.post(options.config, comment, signal)
    ? { status: 'commented', summary, thumb }
    : { status: 'quiet', summary, thumb };
}
