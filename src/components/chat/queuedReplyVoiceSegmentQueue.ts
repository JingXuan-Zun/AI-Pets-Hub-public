import {
  beginQueuedReplyVoiceSegment,
  QUEUED_REPLY_VOICE_PREPARATION_CANCELLED,
} from './queuedReplyVoiceSegmentQueueState';
import {
  prepareQueuedReplyVoiceSegmentTask,
  runQueuedReplyVoiceSegmentTask,
} from './queuedReplyVoiceSegmentTask';
import { type EnqueueQueuedReplyVoiceSegmentOptions } from './queuedReplyVoiceSegmentQueueTypes';
import { resolveSegmentSpeechMood, type SpeechMood } from '../../voice/speechMood';
import { resolvePetMessageExpressionAction } from '../../pet-runtime/interactions/petMessageExpressionSignals';
import { resolvePetVoiceSettings } from '../../voice/petVoiceSettings';
import { beginVoiceOutputJob } from '../../voice/voiceOutputActivity';

const MAX_PARALLEL_QUEUED_VOICE_PREPARATIONS = 8;
// The voice service on this computer makes one sentence at a time, in no particular order among
// those waiting: with 8 waiting, a later sentence could be made before the next one to play.
const MAX_PARALLEL_LOCAL_VOICE_PREPARATIONS = 2;
// A long reply queues many sentences; each one waits for those before it, so its job may
// legitimately last minutes (every sentence still ends within its own length plus a margin).
const QUEUED_SEGMENT_JOB_WATCHDOG_MS = 10 * 60_000;

function releaseQueuedVoicePreparationSlot({
  epoch,
  queuedVoicePreparationActiveCountRef,
  queuedVoicePreparationEpochRef,
  queuedVoicePreparationWaitersRef,
}: Pick<
  EnqueueQueuedReplyVoiceSegmentOptions,
  'queuedVoicePreparationActiveCountRef'
  | 'queuedVoicePreparationEpochRef'
  | 'queuedVoicePreparationWaitersRef'
> & {
  epoch: number;
}) {
  if (queuedVoicePreparationEpochRef.current !== epoch) {
    return;
  }

  const nextWaiterIndex = queuedVoicePreparationWaitersRef.current.findIndex((waiter) => waiter.epoch === epoch);
  const nextWaiter = nextWaiterIndex >= 0
    ? queuedVoicePreparationWaitersRef.current.splice(nextWaiterIndex, 1)[0]
    : null;

  if (nextWaiter) {
    nextWaiter.resolve(true);
    return;
  }

  queuedVoicePreparationActiveCountRef.current = Math.max(0, queuedVoicePreparationActiveCountRef.current - 1);
}

async function acquireQueuedVoicePreparationSlot({
  maxParallel,
  queuedVoicePreparationActiveCountRef,
  queuedVoicePreparationEpochRef,
  queuedVoicePreparationWaitersRef,
}: Pick<
  EnqueueQueuedReplyVoiceSegmentOptions,
  'queuedVoicePreparationActiveCountRef'
  | 'queuedVoicePreparationEpochRef'
  | 'queuedVoicePreparationWaitersRef'
> & { maxParallel: number }) {
  const epoch = queuedVoicePreparationEpochRef.current;

  if (queuedVoicePreparationActiveCountRef.current < maxParallel) {
    queuedVoicePreparationActiveCountRef.current += 1;
  } else {
    const granted = await new Promise<boolean>((resolve) => {
      queuedVoicePreparationWaitersRef.current.push({ epoch, resolve });
    });

    if (!granted || queuedVoicePreparationEpochRef.current !== epoch) {
      throw new Error(QUEUED_REPLY_VOICE_PREPARATION_CANCELLED);
    }
  }

  let released = false;
  return () => {
    if (released) {
      return;
    }

    released = true;
    releaseQueuedVoicePreparationSlot({
      epoch,
      queuedVoicePreparationActiveCountRef,
      queuedVoicePreparationEpochRef,
      queuedVoicePreparationWaitersRef,
    });
  };
}

async function prepareQueuedReplyVoiceSegmentWithConcurrency({
  configRef,
  queuedVoicePreparationActiveCountRef,
  queuedVoicePreparationEpochRef,
  queuedVoicePreparationWaitersRef,
  force,
  segmentText,
  speechMood,
  targetPetId,
}: Pick<
  EnqueueQueuedReplyVoiceSegmentOptions,
  'configRef'
  | 'queuedVoicePreparationActiveCountRef'
  | 'queuedVoicePreparationEpochRef'
  | 'queuedVoicePreparationWaitersRef'
  | 'targetPetId'
> & {
  force: boolean;
  segmentText: string;
  speechMood: SpeechMood;
}) {
  const { ttsProvider } = resolvePetVoiceSettings(configRef.current, targetPetId);
  const releaseSlot = await acquireQueuedVoicePreparationSlot({
    maxParallel: ttsProvider === 'gpt-sovits' ? MAX_PARALLEL_LOCAL_VOICE_PREPARATIONS : MAX_PARALLEL_QUEUED_VOICE_PREPARATIONS,
    queuedVoicePreparationActiveCountRef,
    queuedVoicePreparationEpochRef,
    queuedVoicePreparationWaitersRef,
  });

  try {
    return await prepareQueuedReplyVoiceSegmentTask({
      configRef,
      force,
      segmentText,
      speechMood,
      targetPetId,
    });
  } finally {
    releaseSlot();
  }
}

export function enqueueQueuedReplyVoiceSegment({
  configRef,
  cueMood,
  force = false,
  playbackToken,
  publishStatusMessage,
  queuedVoicePlaybackCursorRef,
  queuedVoicePlaybackSessionsRef,
  queuedVoicePreparationActiveCountRef,
  queuedVoicePreparationEpochRef,
  queuedVoicePreparationWaitersRef,
  queuedVoicePlaybackTaskRef,
  queuedVoiceSegmentCountRef,
  targetPetId,
  text,
  voicePlaybackTokenRef,
}: EnqueueQueuedReplyVoiceSegmentOptions) {
  const segmentText = text.trim();
  if (!segmentText) {
    return;
  }

  const speechMood = resolveSegmentSpeechMood(segmentText, {
    cueMood,
    expressionAction: resolvePetMessageExpressionAction(segmentText),
  });
  const queueDepth = beginQueuedReplyVoiceSegment(targetPetId, queuedVoiceSegmentCountRef);
  // A queued sentence is voice output from the moment it is queued, not only once its audio
  // is being made: a sentence still waiting its turn looked like silence, so a spoken
  // permission question (which stops other synthesis) cut her off mid-reply.
  const endQueuedJob = beginVoiceOutputJob(QUEUED_SEGMENT_JOB_WATCHDOG_MS);
  const preparedPlaybackPromise = prepareQueuedReplyVoiceSegmentWithConcurrency({
    configRef,
    queuedVoicePreparationActiveCountRef,
    queuedVoicePreparationEpochRef,
    queuedVoicePreparationWaitersRef,
    force,
    segmentText,
    speechMood,
    targetPetId,
  });
  void preparedPlaybackPromise.catch(() => undefined);

  const previousTask = queuedVoicePlaybackTaskRef.current.catch(() => undefined);
  const queueTask = previousTask
    .then(() => runQueuedReplyVoiceSegmentTask({
      configRef,
      playbackToken,
      preparedPlaybackPromise,
      publishStatusMessage,
      queueDepth,
      queuedVoicePlaybackCursorRef,
      queuedVoicePlaybackSessionsRef,
      queuedVoiceSegmentCountRef,
      segmentText,
      speechMood,
      targetPetId,
      voicePlaybackTokenRef,
    }))
    .finally(endQueuedJob);

  queuedVoicePlaybackTaskRef.current = queueTask;
}
