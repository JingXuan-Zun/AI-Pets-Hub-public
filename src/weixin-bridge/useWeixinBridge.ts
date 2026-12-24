import { registerPhoneSender } from '../web-learning/phoneShare';
import { useEffect, useRef, type MutableRefObject } from 'react';
import { desktopPetChatStore } from '../chatStore';
import type { DesktopPetChatSendOptions } from '../chatState';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { getDesktopPetSlot } from '../multiPetRoster';
import type { PetConfig } from '../types';
import { replyToFamilyMember } from './weixinFamilyChat';
import { normalizeWeixinBridgeSettings, type WeixinInboundMessage } from './weixinBridgeSettings';
import { blobToBase64, createPhoneOwnerChannel, createPhoneVoiceQueue } from '../phone-channel/phoneOwnerChannel';
import { PHONE_MESSAGE_FAILED, phonePicturesToAttachments } from '../phone-channel/phoneIncoming';
import { formatQqReplyText } from '../phone-channel/phoneReplyRelay';
import { wantsVoiceReply } from '../phone-channel/phoneVoiceWish';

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
// go into the phone's own conversation (shared with QQ: phoneOwnerChannel.ts); everyone else talks
// with her in their own private conversation (weixinFamilyChat.ts), apart from the chat window.
// Voice arrives already turned into text by WeChat. Replies go as text, image stickers as
// pictures, and (by default always) in her own voice as a short video.

type SendMessage = (textOverride?: string, options?: DesktopPetChatSendOptions) => Promise<void>;

// Voice goes as a video, which may be longer than a QQ voice message: about two minutes.
const MAX_VOICE_CHARS = 600;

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
    let ownerAccountId = '';
    // One family message at a time per person, so replies keep their order.
    const familyQueues = new Map<string, Promise<void>>();
    const reply = (accountId: string, text: string) => {
      void weixin.send(accountId, text).then((result) => {
        if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'reply not delivered', { reason: result.error });
      });
    };
    const voiceMode = () => normalizeWeixinBridgeSettings(configRef.current.settings.weixinBridge).voiceReplyMode;
    // Her own voice as a short video with her chat avatar: bots can't send WeChat voice bubbles.
    const sendVoiceTo = async (accountId: string, wavBase64: string, petId: string) => {
      const avatarUrl = getDesktopPetSlot(configRef.current, petId)?.personality.chatAvatarUrl;
      const avatar = avatarUrl ? await fetch(avatarUrl).then((response) => response.blob()).then(blobToBase64).catch(() => '') : '';
      const result = await weixin.sendVoice(accountId, wavBase64, avatar || undefined);
      if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'voice reply not delivered', { reason: result.error });
      return Boolean(result.ok);
    };
    const sendImageTo = async (accountId: string, base64: string) => {
      const result = await weixin.sendImage(accountId, base64);
      if (!result.ok) pushFrontendRuntimeLog('weixin-bridge', 'picture not sent', { reason: result.error });
      return Boolean(result.ok);
    };

    // The owner's conversation (the latest owner login answers).
    const phone = createPhoneOwnerChannel({
      configRef,
      io: {
        channel: 'weixin',
        logTag: 'weixin-bridge',
        maxVoiceChars: MAX_VOICE_CHARS,
        sendImage: (base64) => sendImageTo(ownerAccountId, base64),
        sendText: (text) => reply(ownerAccountId, text),
        sendVoice: (wavBase64, petId) => sendVoiceTo(ownerAccountId, wavBase64, petId),
        voiceMode,
      },
      sendMessage: () => sendMessageRef.current,
    });
    // Family members: their own conversation and login; her voice in order, per person.
    const familyVoice = new Map<string, ReturnType<typeof createPhoneVoiceQueue>>();
    const voiceFor = (accountId: string) => {
      let queue = familyVoice.get(accountId);
      if (!queue) {
        queue = createPhoneVoiceQueue(configRef, { logTag: 'weixin-bridge', maxVoiceChars: MAX_VOICE_CHARS, sendVoice: (wavBase64, petId) => sendVoiceTo(accountId, wavBase64, petId) });
        familyVoice.set(accountId, queue);
      }
      return queue;
    };

    const handleFamilyMessage = async (incoming: WeixinInboundMessage) => {
      const message = withMissedImagesNote(incoming);
      const current = configRef.current;
      const petId = desktopPetChatStore.getState().activePetId;
      const slot = getDesktopPetSlot(current, petId);
      if (!slot) return;
      const attachments = message.images.length ? await phonePicturesToAttachments(message.images, 'weixin') : [];
      const text = await replyToFamilyMember({
        accountId: message.accountId, attachments, config: current, label: message.label, petId: slot.id, personality: slot.personality, text: message.text,
      });
      const visible = formatQqReplyText(text);
      if (!visible) return;
      reply(message.accountId, visible);
      if (wantsVoiceReply(voiceMode(), message.voice, message.text)) voiceFor(message.accountId)(slot.id, visible);
    };

    const handleMessage = (incoming: WeixinInboundMessage) => {
      if (incoming.owner) {
        const message = withMissedImagesNote(incoming);
        ownerAccountId = message.accountId;
        void phone.handleOwnerMessage({
          attachments: () => (message.images.length ? phonePicturesToAttachments(message.images, 'weixin') : Promise.resolve([])),
          text: message.text,
          voice: message.voice,
        }).catch((error) => {
          pushFrontendRuntimeError('weixin-bridge', 'handling a phone message failed', error);
          reply(message.accountId, PHONE_MESSAGE_FAILED);
        });
        return;
      }
      const previous = familyQueues.get(incoming.accountId) ?? Promise.resolve();
      familyQueues.set(incoming.accountId, previous.then(() => handleFamilyMessage(incoming)).catch((error) => {
        pushFrontendRuntimeError('weixin-bridge', 'family message failed', error);
        reply(incoming.accountId, PHONE_MESSAGE_FAILED);
      }));
    };

    const unsubscribeMessages = weixin.onMessage((message) => { if (message) handleMessage(message); });
    const stopRelay = phone.start();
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
      stopRelay();
      unsubscribeMessages();
    };
    // Restart only when the switch changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.enabled]);
}
