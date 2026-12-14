// Picks the GPT-SoVITS manifest emotion for a sentence. With a speech mood (13 kinds) the server gets
// an ordered list like "shy,happy,neutral" and uses the first clip the voice pack has; without one,
// the old 4 body actions map as before. Keys a pack lacks fall back to "neutral" on the sidecar side.
import { speechMoodVoiceKeys, type SpeechMood } from './speechMood';

const EXPRESSION_TO_EMOTION: Record<string, string> = {
  HAPPY: 'happy',
  EATING: 'happy',
  SAD: 'sad',
  SLEEPING: 'sleepy',
};

export function resolveGptSovitsEmotion(expressionAction: string | null | undefined, speechMood?: SpeechMood | null) {
  if (speechMood && speechMood !== 'neutral') return speechMoodVoiceKeys(speechMood).join(',');
  return (expressionAction && EXPRESSION_TO_EMOTION[expressionAction]) || 'neutral';
}
