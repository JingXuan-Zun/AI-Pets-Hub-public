import { useEffect, useRef, type MutableRefObject } from 'react';
import type { DesktopPetChatSendOptions } from '../chatState';
import { desktopPetChatStore } from '../chatStore';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { getDesktopPetSlots } from '../multiPetRoster';
import { phonePicturesToAttachments } from '../phone-channel/phoneIncoming';
import { createPhoneOwnerChannel } from '../phone-channel/phoneOwnerChannel';
import { setPhoneChatTarget } from '../phoneChatTarget';
import type { PetConfig } from '../types';
import { registerPhoneSender } from '../web-learning/phoneShare';
import type { PhoneAppInboundMessage, PhoneAppStatus } from './phoneAppTypes';
import { phoneFilesNote } from './phoneFilesNote';
import { buildPhoneOfflineContext } from './phoneOfflineContext';

// Our own phone app ⇄ the characters (step 2 of docs/idea-inbox/phone-app-v1-plan-20261208.md).
// A third channel of the shared phone conversation (phoneOwnerChannel.ts), next to QQ and WeChat:
// while the phone is connected, what the owner writes there is answered by her here, with her
// persona, memory, tools and voice; replies, pictures, her voice and what she says while the user
// is away go back over the phone's event stream. Every message passed the phone-key signature
// check in electron/phoneAppServer.cjs, so it is the owner's own (fromOwnerKey).

type SendMessage = (textOverride?: string, options?: DesktopPetChatSendOptions) => Promise<void>;

const MAX_VOICE_CHARS = 600;
const MAX_AVATAR_DATA_URL = 200_000;

/** The characters the phone can pick from: id, name and a small avatar (no persona text). */
export function phoneCharacterList(config: PetConfig) {
  return getDesktopPetSlots(config).filter((slot) => slot.enabled).map((slot) => {
    const avatar = slot.personality.chatAvatarUrl ?? '';
    return {
      avatar: avatar.startsWith('data:image/') && avatar.length <= MAX_AVATAR_DATA_URL ? avatar : '',
      id: slot.id,
      name: slot.personality.name || slot.label,
    };
  });
}

export function usePhoneAppBridge({ config, configRef, sendMessage }: {
  config: PetConfig;
  configRef: MutableRefObject<PetConfig>;
  sendMessage: SendMessage;
}) {
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const charactersKey = JSON.stringify(phoneCharacterList(config).map(({ avatar, id, name }) => [id, name, avatar.length]));

  useEffect(() => {
    const app = window.desktopPetShell?.phoneApp;
    if (!app) return undefined;
    // Replies go to the phone the owner last wrote from (or every connected phone).
    let replyDevice = '';
    // Not connected right now: the server keeps replies, notices and pictures and sends them when
    // the phone is back (phoneAppServer.cjs).
    const push = (event: string, data: unknown) => app.push(replyDevice, event, data).then((result) => {
      if (!result.ok && !result.queued && replyDevice) return app.push('', event, data);
      return result;
    });
    let lineCount = 0;
    /** A single finished line (not one of her chat messages) with an id of its own. */
    const pushLine = (event: 'reply' | 'notice', text: string, extra: Record<string, unknown> = {}) => {
      lineCount += 1;
      const id = `line-${Date.now().toString(36)}-${lineCount}`;
      const { activePetId, chatMode } = desktopPetChatStore.getState();
      return event === 'notice'
        ? app.push('', 'notice', { at: Date.now(), id, text, v: 1 })
        : push('reply', { at: Date.now(), messageId: id, mode: chatMode === 'group' ? 'group' : 'single', petId: activePetId, text, v: 1, ...extra });
    };

    const phone = createPhoneOwnerChannel({
      configRef,
      io: {
        channel: 'app',
        live: { push: (event, data) => { void push(event, data); } },
        logTag: 'phone-app',
        maxVoiceChars: MAX_VOICE_CHARS,
        sendImage: async (base64) => Boolean((await push('image', { base64, at: Date.now() })).ok),
        sendText: (text) => { void pushLine('reply', text); },
        sendVoice: async (wavBase64, petId) => Boolean((await push('voice', { at: Date.now(), petId, wavBase64 })).ok),
        // The phone says per message whether it wants her voice (its own switch).
        voiceMode: () => 'mirror',
      },
      sendMessage: () => sendMessageRef.current,
    });

    const handle = (message: PhoneAppInboundMessage) => {
      replyDevice = message.deviceId;
      // The app has its own private / group switch and character picker: that is the target.
      const roster = phoneCharacterList(configRef.current);
      const petId = roster.some((c) => c.id === message.targetPetId) ? message.targetPetId : undefined;
      setPhoneChatTarget({ mode: message.mode === 'group' ? 'group' : 'single', ...(petId ? { petId } : {}) });
      void phone.handleOwnerMessage({
        attachments: () => (message.images?.length ? phonePicturesToAttachments(message.images, 'phone') : Promise.resolve([])),
        fromOwnerKey: message.fromOwnerKey === true,
        turn: { alsoOnPc: message.alsoOnPc === true, clientId: message.clientId, live: typeof message.alsoOnPc === 'boolean' },
        text: [message.text.trim(), phoneFilesNote(message.files ?? [])].filter(Boolean).join('\n'),
        voice: message.wantsVoice === true,
      }).catch((error) => {
        pushFrontendRuntimeError('phone-app', 'handling a phone message failed', error);
        void pushLine('reply', '刚才没处理好这条消息，再发一次试试？', { error: true });
      });
    };

    const unsubscribeMessages = app.onMessage((message) => { if (message) handle(message); });
    const stopRelay = phone.start();
    void app.chatReady?.();
    const unregisterPhone = registerPhoneSender('app', async (text) => Boolean((await pushLine('notice', text)).ok));

    // A phone that (re)connects gets the character list.
    let connected = new Set<string>();
    const onStatus = (status: PhoneAppStatus | null) => {
      const now = new Set((status?.devices ?? []).filter((d) => d.connected).map((d) => d.id));
      for (const id of now) {
        if (!connected.has(id)) void app.push(id, 'characters', { characters: phoneCharacterList(configRef.current) });
      }
      connected = now;
    };
    const unsubscribeStatus = app.onStatus(onStatus);
    // The phone's offline copy is asked for here: personas and memories live in this window's config.
    const unsubscribeContext = app.onContextRequest((request) => {
      if (!request?.requestId) return;
      try {
        void app.respondContext(request.requestId, buildPhoneOfflineContext(configRef.current));
      } catch (error) {
        pushFrontendRuntimeError('phone-app', 'building the offline copy failed', error);
      }
    });
    void app.status().then(onStatus).catch(() => undefined);
    pushFrontendRuntimeLog('phone-app', 'bridge ready');

    return () => {
      unregisterPhone();
      stopRelay();
      unsubscribeMessages();
      unsubscribeStatus();
      unsubscribeContext();
    };
  }, [configRef]);

  // Names or avatars changed: tell connected phones.
  useEffect(() => {
    const app = window.desktopPetShell?.phoneApp;
    if (!app) return;
    void app.push('', 'characters', { characters: phoneCharacterList(configRef.current) });
  }, [charactersKey, configRef]);
}
