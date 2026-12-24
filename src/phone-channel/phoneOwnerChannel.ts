import type { MutableRefObject } from 'react';
import { listBackgroundTasks } from '../agent/background/backgroundTasks';
import { desktopPetChatStore } from '../chatStore';
import type { DesktopPetChatSendOptions } from '../chatState';
import type { ChatMessage, ChatMessageImageAttachment } from '../types';
import { findPendingApproval, replyWhileApprovalWaits } from '../components/chat/approvalExplain';
import { composeApprovalAck, composeApprovalQuestion } from '../components/chat/approvalLines';
import { latestPendingAgentLoopApprovalId } from '../components/chat/runController/agentLoopApprovalRegistry';
import { judgeApprovalAnswerWithModel, resolvePendingApprovalBySpeech } from '../components/chat/voiceApproval';
import { expressionLibraryBridge } from '../expression/expressionLibraryBridge';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { subscribeAppEvents } from '../events/appEvents';
import { phoneChatTarget, sendInPhoneConversation } from '../phoneChatTarget';
import { notePhoneMessage, phoneVoiceRequestedSince } from '../phoneVoiceReply';
import { collectQqRelayOutgoing, createQqRelaySent, createQqRelayState, formatQqReplyText, type QqRelayState } from './phoneReplyRelay';
import { synthesizeBridgeVoice } from './bridgeVoiceAudio';
import { wantsVoiceReply } from './phoneVoiceWish';
import type { PetConfig } from '../types';
import { resolvePetVoiceSettings } from '../voice/petVoiceSettings';
import { prepareSpeechText } from '../voice/speechText';
import { AWAY_AFTER_MS, notePhoneChannelUsed, phoneRelayReason, readAway, type RelayReason } from '../web-learning/phoneShare';
import { createPhoneLiveRelay, type PhonePush } from './phoneLiveRelay';
import { createPhoneLiveVoice } from './phoneLiveVoice';
import { lastPcMessage, replyOrigin, replyTextState, type PhoneTurn } from './phoneTurn';

// The owner's phone conversation, shared by every phone channel (audit 12-01 item 8, 2026-12-03).
//
// QQ and WeChat each had their own copy of "a message from the owner → approval branch or the
// chat; her replies, pictures, stickers and voice → back to the phone", and they had drifted: only
// WeChat read a waiting question aloud, only WeChat passed the pictures on while a card waited, QQ
// took an empty text as the answer to a card. Now one copy; a channel only says how it sends
// (text, picture, voice) and how it receives. A new channel (Telegram…) adds just that.

type SendMessage = (textOverride?: string, options?: DesktopPetChatSendOptions) => Promise<void>;

const RELAY_POLL_MS = 1000;
const AWAY_CHECK_MS = 15_000;
/** A background job or a waiting confirmation: something started from the phone may still be going. */
const workOngoing = () => listBackgroundTasks().length > 0 || Boolean(latestPendingAgentLoopApprovalId());

/** A voice reply says at most this much, cut at a sentence end; the full reply is in the text. */
export function limitVoiceText(text: string, max = 300) {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const head = trimmed.slice(0, max);
  const end = Math.max(...['。', '！', '？', '!', '?', '…', '\n'].map((mark) => head.lastIndexOf(mark)));
  return (end > max / 3 ? head.slice(0, end + 1) : head).trim();
}

export function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/u, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** How one channel talks to the owner's phone. */
export interface PhoneChannelIO {
  /** 'qq' | 'weixin' | 'app' (our own phone app): the relay's channel and the logs. */
  channel: 'qq' | 'weixin' | 'app';
  logTag: string;
  sendText: (text: string) => void;
  /** A picture, base64 of the image file. */
  sendImage: (base64: string) => Promise<boolean> | boolean;
  /** Her voice (WAV, base64) in the channel's own form (QQ voice message, WeChat short video). */
  sendVoice: (wavBase64: string, petId: string) => Promise<boolean>;
  /** How long a voice reply may be (a WeChat video may be longer than a QQ voice message). */
  maxVoiceChars: number;
  voiceMode: () => 'mirror' | 'always' | 'off';
  /** Our own app: messages carry ids and are sent while they are written (phoneLiveRelay.ts). */
  live?: { push: PhonePush };
}

export interface OwnerPhoneMessage {
  text: string;
  /** Sent as a voice message (already turned into text). */
  voice: boolean;
  /** The pictures, read only when needed. */
  attachments: () => Promise<ChatMessageImageAttachment[]>;
  /** Signed with the owner's own key (our phone app), not guessed from the channel. */
  fromOwnerKey?: boolean;
  /** Our own app: what this message asked for (电脑也一起播) and whether it takes live events. */
  turn?: Omit<PhoneTurn, 'channel'>;
}

const FIRST_PIECE_MAX = 24;

/** A long first piece is cut at its first comma-like pause (after a few characters). */
export function withShortFirstPiece(pieces: string[]) {
  const [first, ...rest] = pieces;
  if (!first || first.length <= FIRST_PIECE_MAX) return pieces;
  const match = /^(.{6,}?[，,、；;：:])(.+)$/su.exec(first);
  return match ? [match[1], match[2].trim(), ...rest].filter(Boolean) : pieces;
}

const SECOND_PIECE_MAX = 40;
const LATER_PIECE_MAX = 80;
const TINY_PIECE = 4;

function sentencesOf(pieces: string[]) {
  return pieces.flatMap((piece) => piece.match(/[^。！？!?…～~\n]+[。！？!?…～~]*[」』”"）)]*/gu) ?? [piece])
    .map((sentence) => sentence.trim()).filter(Boolean);
}

/** A sentence longer than max, cut at its pauses (commas) into pieces of at most about max. */
function cutAtPauses(sentence: string, max: number) {
  if (sentence.length <= max) return [sentence];
  const out: string[] = [];
  let current = '';
  for (const part of sentence.match(/[^，,、；;：:]+[，,、；;：:]*/gu) ?? [sentence]) {
    if (current && current.length + part.length > max) { out.push(current); current = ''; }
    current += part;
  }
  if (current) out.push(current);
  return out;
}

/**
 * Our app plays clip by clip. Short clips start her voice sooner but cost more to make (each
 * synthesis has a fixed overhead), so the first clip is small (fastStart) and the later ones are
 * whole sentences joined up to about LATER_PIECE_MAX characters: while she says a long clip the
 * next one is ready, so there are no long silences between clips.
 */
export function splitGrowingVoicePieces(pieces: string[], fastStart: boolean) {
  const sentences = sentencesOf(pieces);
  const out: string[] = [];
  if (fastStart && sentences.length) {
    out.push(...withShortFirstPiece([sentences.shift()!]));
  }
  // The clip after a small one is medium-sized, so it is ready soon too; then full size.
  let current = '';
  const maxNow = () => (out.length <= 1 ? SECOND_PIECE_MAX : LATER_PIECE_MAX);
  for (const sentence of sentences.flatMap((item) => cutAtPauses(item, SECOND_PIECE_MAX))) {
    if (current && current.length + sentence.length > maxNow()) { out.push(current); current = ''; }
    current += sentence;
  }
  if (current) out.push(current);
  // Tiny bits ("嗯。") ride with a neighbour instead of a clip of their own.
  return out.reduce<string[]>((acc, piece) => {
    const last = acc.length - 1;
    if (last >= 0 && (piece.length < TINY_PIECE || acc[last].length < TINY_PIECE)) acc[last] += piece;
    else acc.push(piece);
    return acc;
  }, []);
}

/** Her own voice (the character's voice pack) in the channel's form, one after another. */
export function createPhoneVoiceQueue(configRef: MutableRefObject<PetConfig>, io: Pick<PhoneChannelIO, 'logTag' | 'maxVoiceChars' | 'sendVoice'>) {
  let voiceQueue: Promise<void> = Promise.resolve();
  const log = (message: string) => pushFrontendRuntimeLog(io.logTag, message);
  const speak = async (petId: string, speechText: string) => {
    const voiceSettings = resolvePetVoiceSettings(configRef.current, petId);
    if (voiceSettings.ttsProvider !== 'gpt-sovits') {
      log('voice reply skipped: only character voices (GPT-SoVITS) can be sent');
      return;
    }
    const text = limitVoiceText(prepareSpeechText(speechText, voiceSettings), io.maxVoiceChars);
    if (!text) return;
    try {
      const wav = await synthesizeBridgeVoice(text, voiceSettings);
      if (!await io.sendVoice(await blobToBase64(wav), petId)) log('voice reply not delivered');
    } catch (error) {
      pushFrontendRuntimeError(io.logTag, 'voice reply failed', error);
    }
  };
  return (petId: string, text: string) => { voiceQueue = voiceQueue.then(() => speak(petId, text)); };
}

export function createPhoneOwnerChannel({ configRef, io, sendMessage }: {
  configRef: MutableRefObject<PetConfig>;
  io: PhoneChannelIO;
  sendMessage: () => SendMessage;
}) {
  let relay: QqRelayState | null = null;
  // Everything this channel sent, so a relay that starts again never sends it twice.
  const sent = createQqRelaySent();
  let lastPhoneMessageAt = 0;
  let voiceReplies = false;
  let awayState = { away: false, since: 0 };
  const log = (message: string, details?: Record<string, unknown>) => pushFrontendRuntimeLog(io.logTag, message, details);
  const queueVoice = createPhoneVoiceQueue(configRef, io);
  const live = io.live ? createLiveChannel({ awayState: () => awayState, configRef, io, lastPhoneMessageAt: () => lastPhoneMessageAt, push: io.live.push, wantsVoice: () => wantsVoiceNow() }) : null;

  // Image stickers go as pictures, after the text they belong to.
  const sendSticker = async (assetId: string) => {
    const preview = await expressionLibraryBridge.getPreview(assetId).catch(() => null);
    const base64 = preview?.ok && preview.dataUrl ? preview.dataUrl.replace(/^data:[^,]*,/u, '') : '';
    if (!base64 || !await io.sendImage(base64)) log('sticker not sent', { assetId, reason: base64 ? 'not delivered' : 'image unavailable' });
  };

  const handleOwnerMessage = async (message: OwnerPhoneMessage) => {
    lastPhoneMessageAt = Date.now();
    // What she says while the user is away goes to this app from now on.
    notePhoneChannelUsed(io.channel);
    if (latestPendingAgentLoopApprovalId() && message.text.trim()) {
      // Typed on the phone, so never her own voice: answered even while she is still asking out loud.
      const asked = findPendingApproval()?.title ?? '';
      const decision = await resolvePendingApprovalBySpeech(message.text, judgeApprovalAnswerWithModel(configRef.current.settings), () => false);
      if (decision) {
        // In her own words (approvalLines.ts), the fixed sentence only as a fallback.
        io.sendText(formatQqReplyText(await composeApprovalAck(configRef.current, desktopPetChatStore.getState().activePetId, decision, asked)));
        return;
      }
      // Not a yes/no: she answers it (explains the card, or anything else) and the card keeps waiting.
      const answered = await replyWhileApprovalWaits(configRef.current, message.text, await message.attachments());
      io.sendText(answered ?? '还在等你确认上一步：回复“好”“今天都好”或“不要”就可以。');
      return;
    }
    relay = relay ?? createQqRelayState(Date.now(), sent);
    voiceReplies = wantsVoiceReply(io.voiceMode(), message.voice, message.text);
    notePhoneMessage(lastPhoneMessageAt);
    const attachments = await message.attachments();
    // In the phone's own conversation (private unless asked on the phone), not the PC window's mode.
    const options: DesktopPetChatSendOptions = {
      ...(attachments.length ? { attachments } : {}),
      ...(message.fromOwnerKey ? { fromOwnerKey: true } : {}),
      phoneTurn: { channel: io.channel, ...message.turn },
    };
    const endTurn = live?.beginTurn(message.turn);
    try {
      await sendInPhoneConversation(configRef.current, () => sendMessage()(message.text, options));
    } finally {
      endTurn?.();
    }
  };

  const wantsVoiceNow = () => (voiceReplies || phoneVoiceRequestedSince(lastPhoneMessageAt)) && io.voiceMode() !== 'off';

  // Her chat goes to the phone after a phone message, while something started there is still
  // going, or while the user is away from the computer (phoneShare.ts phoneRelayReason).
  const flush = () => {
    const reason = phoneRelayReason({ away: awayState.away, channel: io.channel, lastPhoneMessageAt, now: Date.now(), workOngoing: workOngoing() });
    if (live) {
      live.flush(reason);
      return;
    }
    if (!reason) {
      relay = null;
      return;
    }
    relay = relay ?? createQqRelayState(reason === 'away' ? awayState.since : Date.now(), sent);
    const { isTyping, messages } = desktopPetChatStore.getState();
    const voiceOn = () => io.voiceMode() !== 'off';
    collectQqRelayOutgoing(messages, relay, isTyping).forEach((item) => {
      if (item.approval) {
        // The confirmation question in her own words (approvalLines.ts), read out in her voice too
        // (unless voice is off) so someone who does not read knows what to answer.
        const approval = item.approval;
        const petId = desktopPetChatStore.getState().activePetId;
        void composeApprovalQuestion(configRef.current, petId, approval).then((line) => {
          const visible = formatQqReplyText(line);
          io.sendText(visible);
          if (voiceOn()) queueVoice(petId, visible);
        });
        return;
      }
      if (item.text) io.sendText(item.text);
      item.imageDataUrls.forEach((dataUrl) => {
        void Promise.resolve(io.sendImage(dataUrl.replace(/^data:[^,]*,/u, ''))).then((ok) => { if (!ok) log('picture not sent'); });
      });
      item.stickerAssetIds.forEach((assetId) => { void sendSticker(assetId); });
      // Voice follows the text it says, in order. Checked again here: when she turns voice off in
      // this very reply, that reply is already text only.
      if (wantsVoiceNow() && item.petId && item.speechText) queueVoice(item.petId, item.speechText);
      // A question waiting for a yes/no is read out too, in the voice of the character doing the task.
      if (!item.petId && item.speechText && voiceOn()) queueVoice(desktopPetChatStore.getState().activePetId, item.speechText);
    });
  };

  /** Starts relaying; returns the stop. */
  const start = () => {
    const timer = setInterval(flush, RELAY_POLL_MS);
    const checkAway = () => { void readAway().then((state) => { awayState = state; }); };
    checkAway();
    const awayTimer = setInterval(checkAway, AWAY_CHECK_MS);
    const unsubscribe = desktopPetChatStore.subscribe(flush);
    const unsubscribeEvents = live?.start(flush);
    return () => {
      clearInterval(timer);
      clearInterval(awayTimer);
      unsubscribe();
      unsubscribeEvents?.();
    };
  };

  return { handleOwnerMessage, start };
}

// A quick answer to something asked at the computer was heard there; a longer job may finish after
// the user has left, and then its result goes to the phone.
const HEARD_AT_PC_MS = 60_000;

/** Our own app's side of the channel: live text, activity, and her voice clip by clip. */
function createLiveChannel({ awayState, configRef, io, lastPhoneMessageAt, push, wantsVoice }: {
  awayState: () => { away: boolean; since: number };
  configRef: MutableRefObject<PetConfig>;
  io: PhoneChannelIO;
  lastPhoneMessageAt: () => number;
  push: PhonePush;
  wantsVoice: () => boolean;
}) {
  const startedAt = Date.now();
  const finishedIds = new Set<string>();
  /** Lines that stayed on the computer: never sent later. */
  const stayedOnPc = new Set<string>();
  let since = 0;
  let working = 0;
  let appIsLive = false;
  /** The computer speaks this answer too, and the phone gets the computer's clips. */
  let pcSpeaks = false;
  const voice = createPhoneLiveVoice({ configRef, logTag: io.logTag, maxVoiceChars: io.maxVoiceChars, push });
  const relay = createPhoneLiveRelay({
    isFinished: (id) => finishedIds.has(id),
    onFinalText: (message, speechText) => { if (wantsVoice() && !pcSpeaks) voice.sayRest(message, speechText); },
    onQuestion: (id, text, petId) => {
      const saidOnPc = pcSpeaks && configRef.current.settings.lifeCompanion?.approvalVoicePromptEnabled !== false;
      if (wantsVoice() && petId && !saidOnPc) voice.say(petId, text, { messageId: id });
    },
    push,
    sendSticker: (assetId, messageId) => {
      void expressionLibraryBridge.getPreview(assetId).catch(() => null).then((preview) => {
        const base64 = preview?.ok && preview.dataUrl ? preview.dataUrl.replace(/^data:[^,]*,/u, '') : '';
        if (base64) push('image', { at: Date.now(), base64, id: `${messageId}:sticker:${assetId}`, messageId, v: 1 });
        else pushFrontendRuntimeLog(io.logTag, 'sticker not sent', { assetId });
      });
    },
  });

  const belongsOnPhone = (message: ChatMessage, reason: RelayReason) => {
    if (!message.id) return false;
    if (stayedOnPc.has(message.id)) return false;
    const origin = replyOrigin(message.id);
    if (origin && origin !== 'pc') return origin.channel === 'app';
    const now = Date.now();
    if (origin === 'pc') {
      // Asked at the computer: answered there, unless the user has left it since.
      const heard = replyTextState(message.id) !== 'writing' && (message.createdAt ?? now) - lastPcMessage() < HEARD_AT_PC_MS;
      if (now - lastPcMessage() < AWAY_AFTER_MS || reason !== 'away') {
        if (heard && replyTextState(message.id)) stayedOnPc.add(message.id);
        return false;
      }
      return true;
    }
    // Something she brings up herself goes to where the user was last: phone or computer.
    if (reason === 'away' || lastPhoneMessageAt() >= Math.max(awayState().since, lastPcMessage())) return true;
    stayedOnPc.add(message.id);
    return false;
  };

  const flush = (reason: RelayReason | null) => {
    const { messages } = desktopPetChatStore.getState();
    relay.flushActivity(messages, working > 0);
    if (!reason) {
      since = 0;
      return;
    }
    since ||= reason === 'away' ? Math.max(awayState().since, startedAt) : Date.now();
    const allow = (message: ChatMessage) => belongsOnPhone(message, reason);
    relay.flush(messages, { allow, live: appIsLive, now: Date.now(), since });
    if (!wantsVoice() || pcSpeaks) return;
    for (const message of messages) {
      if (message.role === 'model' && !message.agentLoopRun && (message.createdAt ?? 0) >= since && replyTextState(message.id) === 'writing' && allow(message)) voice.sayStreaming(message);
    }
  };

  /** A message from the phone starts being answered; returns its end. */
  const beginTurn = (turn: OwnerPhoneMessage['turn']) => {
    appIsLive = turn?.live === true;
    since ||= Date.now();
    voice.restart();
    const target = phoneChatTarget(configRef.current);
    const { settings } = configRef.current;
    const petId = target.petId ?? desktopPetChatStore.getState().activePetId;
    // Group replies are not read aloud on the computer, so the phone makes its own clips.
    pcSpeaks = appIsLive && turn?.alsoOnPc === true && wantsVoice() && target.mode !== 'group'
      && settings.voiceEnabled !== false && settings.autoSpeakResponses !== false && resolvePetVoiceSettings(configRef.current, petId).ttsProvider === 'gpt-sovits';
    const endFollow = pcSpeaks ? voice.followPc(petId) : null;
    working += 1;
    relay.flushActivity(desktopPetChatStore.getState().messages, true);
    return () => {
      working -= 1;
      endFollow?.();
      relay.flushActivity(desktopPetChatStore.getState().messages, working > 0);
    };
  };

  /** Sends at once when a reply's text or stickers are ready. */
  const start = (flushNow: () => void) => subscribeAppEvents((event) => {
    if (event.type === 'reply.finished') {
      finishedIds.add(event.messageId);
      if (finishedIds.size > 500) finishedIds.delete(finishedIds.values().next().value!);
    }
    if (event.type === 'reply.finished' || event.type === 'reply.text') flushNow();
  });

  return { beginTurn, flush, start };
}
