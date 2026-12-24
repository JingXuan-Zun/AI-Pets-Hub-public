import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';

// One line per reply saying where its time went, so "she is slow" can be answered from the log:
// model (first words), tools (between model rounds), voice (making the first sentence). Times,
// counts and lengths only, never words.

/** A voice that has not started by then is not coming (muted, failed). */
const VOICE_WAIT_MS = 60_000;

export type ReplyEnd = 'done' | 'stopped' | 'error';

export interface ReplyTimingSummary {
  end: ReplyEnd;
  /** Turn start → first words on screen. */
  firstTextMs: number | null;
  /** Turn start → her voice starts; null = not spoken. */
  firstVoiceMs: number | null;
  /** How long the voice engine took for that first sentence. */
  firstVoiceSynthesisMs: number | null;
  /** Requests to the model (one per tool round). */
  modelRequests: number;
  /** Turn start → first request to the model. */
  prepareMs: number | null;
  textLength: number;
  textMs: number;
}

/** In one sentence: the runtime log keeps only the first four fields of an object. */
export function describeReplyTiming(summary: ReplyTimingSummary) {
  return `reply timing ${Object.entries(summary).map(([name, value]) => `${name}=${value ?? '-'}`).join(' ')}`;
}

const waitingForVoice = new Map<string, ReplyTiming>();
const voiceKey = (playbackToken: number, petId: string | null) => `${playbackToken}:${petId ?? ''}`;

export class ReplyTiming {
  private readonly startedAt: number;
  private readonly key: string;
  private firstRequestAt: number | null = null;
  private firstTextAt: number | null = null;
  private firstVoice: { at: number; synthesisMs: number } | null = null;
  private ended: { at: number; end: ReplyEnd; textLength: number } | null = null;
  private requests = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    playbackToken: number,
    petId: string | null,
    private readonly now: () => number = () => performance.now(),
    private readonly write: (summary: ReplyTimingSummary) => void = (summary) => pushFrontendRuntimeLog('timing', describeReplyTiming(summary)),
  ) {
    this.startedAt = this.now();
    this.key = voiceKey(playbackToken, petId);
    waitingForVoice.set(this.key, this);
  }

  noteRequest() {
    this.requests += 1;
    this.firstRequestAt ??= this.now();
  }

  noteText() {
    this.firstTextAt ??= this.now();
  }

  noteVoice(synthesisMs: number) {
    if (this.firstVoice) return;
    this.firstVoice = { at: this.now(), synthesisMs };
    if (this.ended) this.report();
  }

  /** The text is complete (or cut off). When it is spoken, the line waits for the voice to start. */
  finish(end: ReplyEnd, textLength: number, spoken: boolean) {
    if (this.ended) return;
    this.ended = { at: this.now(), end, textLength };
    if (end === 'done' && spoken && !this.firstVoice) this.timer = setTimeout(() => this.report(), VOICE_WAIT_MS);
    else this.report();
  }

  private report() {
    if (this.timer) clearTimeout(this.timer);
    if (waitingForVoice.get(this.key) === this) waitingForVoice.delete(this.key);
    const { at, end, textLength } = this.ended!;
    const since = (time: number | null | undefined) => (typeof time === 'number' ? Math.round(time - this.startedAt) : null);
    this.write({
      end,
      firstTextMs: since(this.firstTextAt),
      firstVoiceMs: since(this.firstVoice?.at),
      firstVoiceSynthesisMs: this.firstVoice ? Math.round(this.firstVoice.synthesisMs) : null,
      modelRequests: this.requests,
      prepareMs: since(this.firstRequestAt),
      textLength,
      textMs: since(at) ?? 0,
    });
  }
}

/** A spoken sentence of a reply begins to sound. */
export function noteReplyVoiceStarted(playbackToken: number, petId: string | null, synthesisMs: number) {
  waitingForVoice.get(voiceKey(playbackToken, petId))?.noteVoice(synthesisMs);
}
