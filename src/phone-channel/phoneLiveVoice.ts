import type { MutableRefObject } from 'react';
import { waitForSilence } from '../components/chat/runController/approvalAnnouncement';
import { extractReadySpeechSegments } from '../components/chat/streamingSpeechBoundaryUtils';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { formatQqReply } from './phoneReplyRelay';
import { splitBridgeVoiceText } from './bridgeVoiceAudio';
import type { ChatMessage, PetConfig } from '../types';
import { resolveGptSovitsEmotion } from '../voice/gptSovitsEmotion';
import { resolvePetVoiceSettings } from '../voice/petVoiceSettings';
import { resolveLastCueMood, resolveSegmentSpeechMood } from '../voice/speechMood';
import { prepareSpeechText } from '../voice/speechText';
import { synthesizeGptSovitsWav, tapGptSovitsClips } from '../voice/ttsGptSovitsPlayback';
import { wavAtSpeechRate } from '../voice/wavSpeechRate';
import { blobToBase64, limitVoiceText, splitGrowingVoicePieces } from './phoneOwnerChannel';
import type { PhonePush } from './phoneLiveRelay';
import { replyTextState } from './phoneTurn';

// Her voice for our phone app, clip by clip.
// - Phone only (the usual case): each finished sentence of a reply still being written is made into
//   a clip at once, in the sentence's own mood, and the computer stays silent.
// - 电脑也一起播: the computer speaks as always; the very same clips go to the phone once the
//   computer has finished, so nothing is made twice.

const PC_QUIET_ATTEMPTS = 10;

async function waitForPcQuiet() {
  for (let attempt = 0; attempt < PC_QUIET_ATTEMPTS; attempt += 1) if (await waitForSilence()) return;
}

export function createPhoneLiveVoice({ configRef, logTag, maxVoiceChars, push }: {
  configRef: MutableRefObject<PetConfig>;
  logTag: string;
  maxVoiceChars: number;
  push: PhonePush;
}) {
  let queue: Promise<void> = Promise.resolve();
  // A newer message from the phone: clips of the old answer still waiting are dropped.
  let epoch = 0;
  let index = 0;
  const spoken = new Map<string, number>();
  const log = (message: string) => pushFrontendRuntimeLog(logTag, message);

  const enqueue = (job: () => Promise<void>) => {
    const mine = epoch;
    queue = queue.then(async () => {
      if (mine !== epoch) return;
      try {
        await job();
      } catch (error) {
        if (mine === epoch) pushFrontendRuntimeError(logTag, 'voice clip failed', error);
      }
    });
  };
  const send = async (clip: Blob, petId: string, messageId: string | undefined, rate: number) => {
    const wavBase64 = await blobToBase64(await wavAtSpeechRate(clip, rate));
    index += 1;
    push('voice', { at: Date.now(), index, ...(messageId ? { messageId } : {}), petId, v: 1, wavBase64 });
  };

  /** Speaks text on the phone. `fastStart`: it begins a reply, so its first clip is kept small. */
  const say = (petId: string, speechText: string, options: { cueText?: string; fastStart?: boolean; messageId?: string } = {}) => {
    const settings = resolvePetVoiceSettings(configRef.current, petId);
    if (settings.ttsProvider !== 'gpt-sovits') {
      log('voice skipped: only character voices (GPT-SoVITS) can be sent');
      return;
    }
    const cueMood = resolveLastCueMood(options.cueText ?? speechText);
    const text = limitVoiceText(prepareSpeechText(speechText, settings), maxVoiceChars);
    if (!text) return;
    for (const piece of splitGrowingVoicePieces(splitBridgeVoiceText(text), options.fastStart !== false)) {
      enqueue(async () => {
        const mine = epoch;
        const mood = resolveSegmentSpeechMood(piece, { cueMood });
        const clip = await synthesizeGptSovitsWav(piece, settings, resolveGptSovitsEmotion(null, mood));
        if (mine === epoch) await send(clip, petId, options.messageId, settings.speechPlaybackRate);
      });
    }
  };

  /** Complete sentences of a reply still being written. */
  const sayStreaming = (message: ChatMessage) => {
    if (!message.petId || replyTextState(message.id) !== 'writing') return;
    const { remaining, segments } = extractReadySpeechSegments(formatQqReply(message).speechText, { flushAll: false });
    // Only sentences with text after them: the last one may still grow.
    const ready = remaining.trim() ? segments.length : Math.max(0, segments.length - 1);
    const done = spoken.get(message.id) ?? 0;
    if (ready <= done) return;
    if (done === 0) {
      say(message.petId, segments[0], { cueText: message.text, fastStart: true, messageId: message.id });
      spoken.set(message.id, 1);
      return;
    }
    // Later ones in batches long enough that the next clip is made while this one plays.
    const batch = segments.slice(done, ready).join('');
    if (batch.length < (done === 1 ? 30 : 60)) return;
    say(message.petId, batch, { cueText: message.text, fastStart: false, messageId: message.id });
    spoken.set(message.id, ready);
  };

  /** The finished reply: what was not said while it was written. */
  const sayRest = (message: ChatMessage, speechText: string) => {
    if (!message.petId) return;
    const done = spoken.get(message.id) ?? 0;
    spoken.delete(message.id);
    const { remaining, segments } = extractReadySpeechSegments(speechText, { flushAll: true });
    const rest = done ? [...segments, remaining.trim()].filter(Boolean).slice(done).join('') : speechText;
    if (rest.trim()) say(message.petId, rest, { fastStart: !done, messageId: message.id });
  };

  // The computer's own clips, in the order it says them, for 电脑也一起播.
  let untap: (() => void) | null = null;
  const followPc = (petId: string) => {
    untap?.();
    const mine = epoch;
    const settings = resolvePetVoiceSettings(configRef.current, petId);
    const stop = tapGptSovitsClips((clip) => {
      if (mine !== epoch) return;
      // Kept from being "unhandled" when the computer cancels it before its turn here.
      const settled = clip.catch(() => null);
      enqueue(async () => {
        const wav = await settled;
        if (!wav) return;
        await waitForPcQuiet();
        if (mine === epoch) await send(wav, petId, undefined, settings.speechPlaybackRate);
      });
    });
    untap = stop;
    /** The reply is done: stops listening once the computer has said everything. */
    return () => { void waitForPcQuiet().then(() => { stop(); if (untap === stop) untap = null; }); };
  };

  /** A new message from the phone. */
  const restart = () => {
    epoch += 1;
    untap?.();
    untap = null;
  };

  return { followPc, restart, say, sayRest, sayStreaming };
}
