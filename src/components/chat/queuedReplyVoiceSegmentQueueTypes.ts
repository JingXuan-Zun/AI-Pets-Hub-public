import { type MutableRefObject } from 'react';
import { type PetConfig } from '../../types';
import { type QueuedReplyVoicePlaybackRefs } from './queuedReplyVoicePlaybackTypes';
import { type SpeechMood } from '../../voice/speechMood';

export interface EnqueueQueuedReplyVoiceSegmentOptions extends QueuedReplyVoicePlaybackRefs {
  configRef: MutableRefObject<PetConfig>;
  publishStatusMessage: (message: string) => void;
  text: string;
  playbackToken: number;
  targetPetId: string | null;
  /** Latest mood cue she wrote before this sentence (read from the raw reply, see createReplyMoodTracker). */
  cueMood?: SpeechMood | null;
  /** A replay the user asked for: plays even with auto-reading turned off. */
  force?: boolean;
}
