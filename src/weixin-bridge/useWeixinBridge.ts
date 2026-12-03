import { phoneRelayReason, readAway, registerPhoneSender } from '../web-learning/phoneShare';
import { listBackgroundTasks } from '../agent/background/backgroundTasks';
import { useEffect, useRef, type MutableRefObject } from 'react';
import { desktopPetChatStore } from '../chatStore';
import type { DesktopPetChatSendOptions } from '../chatState';
import { createChatImageAttachmentsFromFiles, MAX_CHAT_IMAGE_ATTACHMENTS } from '../components/chat/chatImageAttachmentUtils';
import { latestPendingAgentLoopApprovalId } from '../components/chat/runController/agentLoopApprovalRegistry';
import { findPendingApproval, replyWhileApprovalWaits } from '../components/chat/approvalExplain';
import { composeApprovalAck, composeApprovalQuestion } from '../components/chat/approvalLines';
import { judgeApprovalAnswerWithModel, resolvePendingApprovalBySpeech } from '../components/chat/voiceApproval';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { collectQqRelayOutgoing, createQqRelayState, formatQqReplyText, type QqRelayState } from '../qq-bridge/qqBridgeRelay';
import { wantsVoiceReply } from '../qq-bridge/qqBridgeSettings';
import { limitVoiceText } from '../qq-bridge/useQqBridge';
import { expressionLibraryBridge } from '../expression/expressionLibraryBridge';
import { getDesktopPetSlot } from '../multiPetRoster';
import { resolvePetVoiceSettings } from '../voice/petVoiceSettings';
import { prepareSpeechText } from '../voice/speechText';
import { synthesizeBridgeVoice } from '../qq-bridge/bridgeVoiceAudio';
import type { PetConfig } from '../types';
import { replyToFamilyMember } from './weixinFamilyChat';
import { normalizeWeixinBridgeSettings, type WeixinInboundMessage } from './weixinBridgeSettings';
import { sendInPhoneConversation } from '../phoneChatTarget';

/**
 * Pictures from the phone that the PC could not download (12-02): a note goes with the text, so
 * she tells the person in her own words instead of the picture silently vanishing.
 */
export function withMissedImagesNote(message: WeixinInboundMessage): WeixinInboundMessage {
  if (!message.missedImages) return message;
  const note = `（对方还发了 ${message.missedImages} 张图片，但电脑没能从微信下载下来，可能是网络或代理连不上微信的图片服务器。你没看到图片内容，别猜，告诉对方没收到图、可以再发一次。）`;
  return { ...message, text: message.text ? `${message.text}\n${note}` : note };
}

// Phone WeChat ⇄ the character. Each family member scans their own login. The owner's messages
// go into the chat like typing in the chat window (tools, approvals, everything); her replies and
// approval questions go back. Everyone else talks with her in their own private conversation
// (weixinFamilyChat.ts), apart from the chat window. Voice arrives already turned into text by
// WeChat. Replies go as text, image stickers as pictures, and (by default always) in her own
// voice as a short video.

type SendMessage = (textOverride?: string, options?: DesktopPetChatSendOptions) => Promise<void>;

// After this long without a message from the owner's phone, replies stop going to WeChat.
const RELAY_POLL_MS = 1000;
const AWAY_CHECK_MS = 15_000;
/** A background job or a waiting confirmation: something started from the phone may still be going. */
const workOngoing = () => listBackgroundTasks().length > 0 || Boolean(latestPendingAgentLoopApprovalId());
// Voice goes as a video, which may be longer than a QQ voice message: about two minutes.
const MAX_VOICE_CHARS = 600;

async function dataUrlsToAttachments(dataUrls: string[]) {
  const files: File[] = [];
  for (const dataUrl of dataUrls.slice(0, MAX_CHAT_IMAGE_ATTACHMENTS)) {
    const blob = await (await fetch(dataUrl)).blob();
    files.push(new File([blob], `weixin-${files.length + 1}.${blob.type.split('/')[1] ?? 'jpg'}`, { type: blob.type }));
  }
  return createChatImageAttachmentsFromFiles(files);
}

function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/u, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function useWeixinBridge({ config, configRef, sendMessage }: {
  config: PetConfig;
  configRef: MutableRefObject<PetConfig>;
  sendMessage: SendMessage;
}) {
  const settings = normalizeWeixinBridgeSettings(config.settings.weixinBridge);
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  useEffect(() => {
    const weixin = window.desktopPetShell?.weixin;
    if (!weixin) return undefined;
    if (!settings.enabled) {
      void weixin.stop();
      return undefined;
    }
    let relay: QqRelayState | null = null;
    let ownerAccountId = '';
    let lastOwnerMessageAt = 0;
    let ownerVoiceReplies = false;
    let voiceQueue: Promise<void> = Promise.resolve();
    // One family message at a time per person, so replies keep their order.
    const familyQueues = new Map<string, Promise<void>>();
    const reply = (accountId: string, text: string) => {
      void weixin.send(accountId, text).then((result) => {
        if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'reply not delivered', { reason: result.error });
      });
    };
    const voiceMode = () => normalizeWeixinBridgeSettings(configRef.current.settings.weixinBridge).voiceReplyMode;

    // Her own voice (the character's voice pack), sent as a short video with her chat avatar:
    // bots can't send WeChat voice bubbles.
    const sendVoice = async (accountId: string, petId: string, speechText: string) => {
      const voiceSettings = resolvePetVoiceSettings(configRef.current, petId);
      if (voiceSettings.ttsProvider !== 'gpt-sovits') {
        pushFrontendRuntimeLog('weixin-bridge', 'voice reply skipped: only character voices (GPT-SoVITS) can be sent');
        return;
      }
      const text = limitVoiceText(prepareSpeechText(speechText, voiceSettings), MAX_VOICE_CHARS);
      if (!text) return;
      try {
        const wav = await synthesizeBridgeVoice(text, voiceSettings);
        const avatarUrl = getDesktopPetSlot(configRef.current, petId)?.personality.chatAvatarUrl;
        const avatar = avatarUrl ? await fetch(avatarUrl).then((response) => response.blob()).then(blobToBase64).catch(() => '') : '';
        const result = await weixin.sendVoice(accountId, await blobToBase64(wav), avatar || undefined);
        if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'voice reply not delivered', { reason: result.error });
      } catch (error) {
        pushFrontendRuntimeError('weixin-bridge', 'voice reply failed', error);
      }
    };
    // Image stickers go as pictures, after the text they belong to.
    const sendSticker = async (accountId: string, assetId: string) => {
      const preview = await expressionLibraryBridge.getPreview(assetId).catch(() => null);
      const base64 = preview?.ok && preview.dataUrl ? preview.dataUrl.replace(/^data:[^,]*,/u, '') : '';
      const result = base64 ? await weixin.sendImage(accountId, base64) : { error: 'image unavailable', ok: false };
      if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'sticker not sent', { assetId, reason: result.error });
    };

    const handleOwnerMessage = async (incoming: WeixinInboundMessage) => {
      const message = withMissedImagesNote(incoming);
      ownerAccountId = message.accountId;
      lastOwnerMessageAt = Date.now();
      if (latestPendingAgentLoopApprovalId() && message.text) {
        // Typed on the phone, so never her own voice: answered even while she is still asking out loud.
        const asked = findPendingApproval()?.title ?? '';
        const decision = await resolvePendingApprovalBySpeech(message.text, judgeApprovalAnswerWithModel(configRef.current.settings), () => false);
        if (!decision) {
          // Not a yes/no: she answers it (explains the card, or anything else) and the card keeps waiting.
          const attachments = message.images.length ? await dataUrlsToAttachments(message.images) : [];
          const answered = await replyWhileApprovalWaits(configRef.current, message.text, attachments);
          reply(message.accountId, answered ?? '还在等你确认上一步：回复“好”“今天都好”或“不要”就可以。');
          return;
        }
        // In her own words (approvalLines.ts), the fixed sentence only as a fallback.
        reply(message.accountId, formatQqReplyText(await composeApprovalAck(configRef.current, desktopPetChatStore.getState().activePetId, decision, asked)));
        return;
      }
      relay = relay ?? createQqRelayState(Date.now());
      ownerVoiceReplies = wantsVoiceReply(voiceMode(), message.voice, message.text);
      const attachments = message.images.length ? await dataUrlsToAttachments(message.images) : [];
      // In the phone's own conversation (private unless asked on the phone), not the PC window's mode.
      await sendInPhoneConversation(configRef.current, () => sendMessageRef.current(message.text, attachments.length ? { attachments } : undefined));
    };

    const handleFamilyMessage = async (incoming: WeixinInboundMessage) => {
      const message = withMissedImagesNote(incoming);
      const current = configRef.current;
      const petId = desktopPetChatStore.getState().activePetId;
      const slot = getDesktopPetSlot(current, petId);
      if (!slot) return;
      const attachments = message.images.length ? await dataUrlsToAttachments(message.images) : [];
      const text = await replyToFamilyMember({
        accountId: message.accountId, attachments, config: current, label: message.label, petId: slot.id, personality: slot.personality, text: message.text,
      });
      const visible = formatQqReplyText(text);
      if (!visible) return;
      reply(message.accountId, visible);
      if (wantsVoiceReply(voiceMode(), message.voice, message.text)) await sendVoice(message.accountId, slot.id, visible);
    };

    const handleMessage = (message: WeixinInboundMessage) => {
      if (message.owner) {
        void handleOwnerMessage(message).catch((error) => {
          pushFrontendRuntimeError('weixin-bridge', 'handling a phone message failed', error);
          reply(message.accountId, '刚才没处理好这条消息，再发一次试试？');
        });
        return;
      }
      const previous = familyQueues.get(message.accountId) ?? Promise.resolve();
      familyQueues.set(message.accountId, previous.then(() => handleFamilyMessage(message)).catch((error) => {
        pushFrontendRuntimeError('weixin-bridge', 'family message failed', error);
        reply(message.accountId, '刚才没处理好这条消息，再发一次试试？');
      }));
    };

    // The owner's conversation: replies posted in the chat window go back to the owner's WeChat.
    const flush = () => {
      // After a phone message, while something started there is still going, or while the user is
      // away from the computer (phoneShare.ts phoneRelayReason): her chat goes to the phone.
      const reason = phoneRelayReason({ away: awayState.away, channel: 'weixin', lastPhoneMessageAt: lastOwnerMessageAt, now: Date.now(), workOngoing: workOngoing() });
      if (!reason) {
        relay = null;
        return;
      }
      relay = relay ?? createQqRelayState(reason === 'away' ? awayState.since : Date.now());
      const { isTyping, messages } = desktopPetChatStore.getState();
      const accountId = ownerAccountId;
      collectQqRelayOutgoing(messages, relay, isTyping).forEach((item) => {
        if (item.approval) {
          // The confirmation question in her own words (approvalLines.ts), read out in her voice too
          // (unless voice is off) so someone who does not read knows what to answer.
          const approval = item.approval;
          const petId = desktopPetChatStore.getState().activePetId;
          void composeApprovalQuestion(configRef.current, petId, approval).then((line) => {
            const visible = formatQqReplyText(line);
            reply(accountId, visible);
            if (voiceMode() !== 'off') voiceQueue = voiceQueue.then(() => sendVoice(accountId, petId, visible));
          });
          return;
        }
        if (item.text) reply(accountId, item.text);
        item.imageDataUrls.forEach((dataUrl) => {
          void weixin.sendImage(accountId, dataUrl.replace(/^data:[^,]*,/u, '')).then((result) => {
            if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'picture not sent', { reason: result.error });
          });
        });
        item.stickerAssetIds.forEach((assetId) => { void sendSticker(accountId, assetId); });
        // Voice follows the text it says, in order (synthesis takes a few seconds per reply).
        // Checked again here: when she turns voice off in this very reply, that reply is already text only.
        if (ownerVoiceReplies && voiceMode() !== 'off' && item.petId && item.speechText) voiceQueue = voiceQueue.then(() => sendVoice(accountId, item.petId!, item.speechText));
        // A question waiting for a yes/no is read out too (unless voice is off), in the voice of
        // the character doing the task, so someone who does not read knows what to answer.
        if (!item.petId && item.speechText && voiceMode() !== 'off') {
          const petId = desktopPetChatStore.getState().activePetId;
          voiceQueue = voiceQueue.then(() => sendVoice(accountId, petId, item.speechText));
        }
      });
    };

    const unsubscribeMessages = weixin.onMessage((message) => { if (message) handleMessage(message); });
    const timer = setInterval(flush, RELAY_POLL_MS);
    // Away from the computer? Looked up now and then (the relay decides with it).
    let awayState = { away: false, since: 0 };
    const checkAway = () => { void readAway().then((state) => { awayState = state; }); };
    checkAway();
    const awayTimer = setInterval(checkAway, AWAY_CHECK_MS);
    const unsubscribeChat = desktopPetChatStore.subscribe(flush);
    void weixin.start().then((result) => pushFrontendRuntimeLog('weixin-bridge', result.ok ? 'bridge started' : 'bridge waiting for a QR login', result.error ? { reason: result.error } : undefined));

    // Others (online learning) can reach the owner while the bridge is on: the login marked as the owner's.
    const unregisterPhone = registerPhoneSender('weixin', async (text) => {
      const status = await weixin.status() as { accounts?: Array<{ id: string; owner?: boolean }> } | null;
      const owner = status?.accounts?.find((account) => account.owner);
      if (!owner) return false;
      const result = await weixin.send(owner.id, text);
      return Boolean(result?.ok);
    });

    return () => {
      unregisterPhone();
      clearInterval(timer);
      clearInterval(awayTimer);
      unsubscribeChat();
      unsubscribeMessages();
    };
    // Restart only when the switch changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.enabled]);
}
