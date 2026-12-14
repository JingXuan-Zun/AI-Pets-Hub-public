import type { MutableRefObject } from 'react';
import { listBackgroundTasks } from '../agent/background/backgroundTasks';
import { desktopPetChatStore } from '../chatStore';
import type { DesktopPetChatSendOptions } from '../chatState';
import type { ChatMessageImageAttachment } from '../types';
import { findPendingApproval, replyWhileApprovalWaits } from '../components/chat/approvalExplain';
import { composeApprovalAck, composeApprovalQuestion } from '../components/chat/approvalLines';
import { latestPendingAgentLoopApprovalId } from '../components/chat/runController/agentLoopApprovalRegistry';
import { judgeApprovalAnswerWithModel, resolvePendingApprovalBySpeech } from '../components/chat/voiceApproval';
import { expressionLibraryBridge } from '../expression/expressionLibraryBridge';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { sendInPhoneConversation } from '../phoneChatTarget';
import { notePhoneMessage, phoneVoiceRequestedSince } from '../phoneVoiceReply';
import { collectQqRelayOutgoing, createQqRelaySent, createQqRelayState, formatQqReplyText, type QqRelayState } from '../qq-bridge/qqBridgeRelay';
import { synthesizeBridgeVoice } from '../qq-bridge/bridgeVoiceAudio';
import { wantsVoiceReply } from '../qq-bridge/qqBridgeSettings';
import type { PetConfig } from '../types';
import { resolvePetVoiceSettings } from '../voice/petVoiceSettings';
import { prepareSpeechText } from '../voice/speechText';
import { notePhoneChannelUsed, phoneRelayReason, readAway } from '../web-learning/phoneShare';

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
}

export interface OwnerPhoneMessage {
  text: string;
  /** Sent as a voice message (already turned into text). */
  voice: boolean;
  /** The pictures, read only when needed. */
  attachments: () => Promise<ChatMessageImageAttachment[]>;
  /** Signed with the owner's own key (our phone app), not guessed from the channel. */
  fromOwnerKey?: boolean;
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
    };
    await sendInPhoneConversation(configRef.current, () => sendMessage()(message.text, Object.keys(options).length ? options : undefined));
  };

  // Her chat goes to the phone after a phone message, while something started there is still
  // going, or while the user is away from the computer (phoneShare.ts phoneRelayReason).
  const flush = () => {
    const reason = phoneRelayReason({ away: awayState.away, channel: io.channel, lastPhoneMessageAt, now: Date.now(), workOngoing: workOngoing() });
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
      if ((voiceReplies || phoneVoiceRequestedSince(lastPhoneMessageAt)) && voiceOn() && item.petId && item.speechText) queueVoice(item.petId, item.speechText);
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
    return () => {
      clearInterval(timer);
      clearInterval(awayTimer);
      unsubscribe();
    };
  };

  return { handleOwnerMessage, start };
}
