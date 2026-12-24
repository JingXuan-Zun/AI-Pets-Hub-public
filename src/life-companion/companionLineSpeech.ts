// Lines the character posts on her own (desktop awareness, screen watch, life companion prompts,
// game companion) are spoken like replies. The chat session registers the speaker because it owns
// voice playback; without one (e.g. no chat session mounted) the line is only shown.
import { noteSelfStartedSpeech } from './selfStartedSpeech';

export interface CompanionLineOptions {
  /** A remark on what is happening this moment (a game, the screen): dropped when she cannot say it now. */
  live?: boolean;
  /** Aborted when the user disconnects what the line is about: her voice stops, also mid-line. */
  signal?: AbortSignal;
}
type CompanionLineSpeaker = (text: string, petId: string | null, options?: CompanionLineOptions) => void;

let speaker: CompanionLineSpeaker | null = null;

export function registerCompanionLineSpeaker(next: CompanionLineSpeaker) {
  speaker = next;
  return () => {
    if (speaker === next) speaker = null;
  };
}

export function speakCompanionLine(text: string, petId: string | null, options?: CompanionLineOptions) {
  if (!text.trim()) return;
  // Noted even when it is only shown: it still interrupts.
  noteSelfStartedSpeech();
  speaker?.(text, petId, options);
}
