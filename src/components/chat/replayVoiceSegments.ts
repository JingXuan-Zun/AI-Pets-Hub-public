// Replaying a message reads it sentence by sentence, like a live reply: the first sentence plays
// after a few seconds while the rest is still being made. Before 12-10 the whole message was made
// in one piece, so a long one stayed silent for ~30 s and looked like it had been cancelled.
import { createSpeechBracketFilterState, filterSpeechBracketContentChunk } from '../../voice/speechText';
import { createReplyMoodTracker, type SpeechMood } from '../../voice/speechMood';

type Enqueue = (text: string, playbackToken: number, targetPetId: string | null, cueMood?: SpeechMood | null, force?: boolean) => void;

/** Pieces of the raw text that end at a sentence end, a line break or a closing bracket. */
const PIECE_REGEX = /[^。！？!?…\n）)】\]]*[。！？!?…\n）)】\]]+|[^。！？!?…\n）)】\]]+$/gu;

export function enqueueReplayVoiceSegments(options: {
  enqueue: Enqueue;
  extractStreamingSpeech: (buffer: string, hasQueuedSpeechSegment: boolean) => { remaining: string; segments: string[] };
  playbackToken: number;
  skipBracketContent: boolean;
  targetPetId: string;
  text: string;
}) {
  const { enqueue, extractStreamingSpeech, playbackToken, skipBracketContent, targetPetId, text } = options;
  const moodTracker = createReplyMoodTracker();
  const bracketState = createSpeechBracketFilterState();
  // The whole text is known, so it is cut where the mood changes and each stretch is split on its
  // own: a sentence never takes a cue written after it, and no piece mixes two moods.
  const runs: Array<{ mood: SpeechMood | null; text: string }> = [];
  for (const piece of text.match(PIECE_REGEX) ?? []) {
    const mood = moodTracker.observe(piece);
    const spoken = skipBracketContent ? filterSpeechBracketContentChunk(piece, bracketState) : piece;
    if (!spoken) continue;
    const last = runs[runs.length - 1];
    if (last && last.mood === mood) last.text += spoken;
    else runs.push({ mood, text: spoken });
  }

  let count = 0;
  for (const run of runs) {
    // The splitter hands out what is ready and keeps the rest; call it until it stops making progress.
    let rest = run.text;
    const segments: string[] = [];
    for (let guard = 0; guard < 200 && rest.trim(); guard += 1) {
      const extraction = extractStreamingSpeech(rest, count + segments.length > 0);
      if (!extraction.segments.length) break;
      segments.push(...extraction.segments);
      rest = extraction.remaining;
    }
    if (rest.trim()) segments.push(rest);
    for (const segment of segments) {
      if (!segment.trim()) continue;
      // Replays are asked for by the user, so they play even with auto-reading turned off.
      enqueue(segment.trim(), playbackToken, targetPetId, run.mood, true);
      count += 1;
    }
  }
  return count;
}
