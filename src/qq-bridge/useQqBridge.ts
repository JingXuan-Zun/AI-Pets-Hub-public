import { registerPhoneSender } from '../web-learning/phoneShare';
import { useEffect, useRef, type MutableRefObject } from 'react';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { PetConfig } from '../types';
import { createOneBotClient, type OneBotImage, type OneBotPrivateMessage } from './oneBotClient';
import type { DesktopPetChatSendOptions } from '../chatState';
import { createChatImageAttachmentsFromFiles, MAX_CHAT_IMAGE_ATTACHMENTS } from '../components/chat/chatImageAttachmentUtils';
import { normalizeQqBridgeSettings, resolveQqBridgeBlocker, usesSnowLumaHelpers } from './qqBridgeSettings';
import { resolveConversationSttSettings } from '../voice/conversationSttModel';
import { transcribeLocalVoice } from '../voice/runtime';
import { createPhoneOwnerChannel, limitVoiceText } from '../phone-channel/phoneOwnerChannel';

// Phone QQ ⇄ the character: a private message from the owner's QQ goes into the phone's own
// conversation; her replies and any approval question go back to QQ. Messages from anyone else are
// ignored: she can operate this computer. What a phone conversation does is shared with WeChat
// (phoneOwnerChannel.ts); this file is QQ's connection (OneBot), its voice messages and pictures.

// Kept for older imports; the shared copy lives in phoneOwnerChannel.ts.
export { limitVoiceText };

/** A QQ voice message says at most this much (cut at a sentence end); the full reply is in the text. */
const MAX_VOICE_CHARS = 300;
/** How often the open connection is checked (oneBotClient checkHealth). */
const HEALTH_CHECK_MS = 30_000;

type SendMessage = (textOverride?: string, options?: DesktopPetChatSendOptions) => Promise<void>;

export function useQqBridge({ config, configRef, sendMessage }: {
  config: PetConfig;
  configRef: MutableRefObject<PetConfig>;
  sendMessage: SendMessage;
}) {
  const settings = normalizeQqBridgeSettings(config.settings.qqBridge);
  const accessToken = config.settings.qqBridgeAccessToken ?? '';
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  // SnowLuma in the background: started when the switch is on (unless it already runs), the
  // copy the pet started is stopped when the switch goes off. Not tied to this component's
  // lifetime, so a page reload doesn't restart it.
  useEffect(() => {
    const snowLuma = window.desktopPetShell?.snowLuma;
    if (!snowLuma) return;
    if (settings.enabled && settings.autoStartSnowLuma && usesSnowLumaHelpers(settings)) {
      void snowLuma.ensureRunning({ dir: settings.snowLumaDir, wsUrl: settings.wsUrl }).then((result) => {
        pushFrontendRuntimeLog('qq-bridge', result.ok ? (result.started ? 'SnowLuma started in the background' : 'SnowLuma already running') : 'SnowLuma not started', result.error ? { error: result.error } : undefined);
      });
    } else if (!settings.enabled) {
      void snowLuma.stop();
    }
  }, [settings.enabled, settings.autoStartSnowLuma, settings.provider, settings.snowLumaDir, settings.wsUrl]);

  useEffect(() => {
    const blocker = resolveQqBridgeBlocker(settings);
    if (blocker) return undefined;
    const owner = settings.ownerQq;
    let retries = 0;

    const client = createOneBotClient({
      accessToken,
      // A token typed in the settings wins; otherwise use the one SnowLuma made for its server.
      resolveAccessToken: accessToken.trim() || !usesSnowLumaHelpers(settings) ? undefined : async () => {
        const found = await window.desktopPetShell?.snowLuma?.wsToken?.({ dir: settings.snowLumaDir, ownerQq: owner, wsUrl: settings.wsUrl });
        return found?.found ? found.token ?? '' : '';
      },
      url: settings.wsUrl,
      onStatus: (status, detail) => {
        // While QQ is not running it retries every 30 s; logging each retry pushed everything else
        // out of the 500-line log within minutes (12-03). Log the first failure and then every 10th.
        if (status === 'connected') retries = 0;
        else if (status === 'disconnected') retries += 1;
        if (status === 'connected' || retries <= 1 || retries % 10 === 0) {
          pushFrontendRuntimeLog('qq-bridge', `status ${status}`, { ...(detail ? { detail } : {}), ...(retries > 1 ? { retries } : {}) });
        }
        if (status === 'connected') void checkAccount();
      },
      onMessage: (message) => { void handleMessage(message); },
      onSendFailed: (text, reason) => pushFrontendRuntimeLog('qq-bridge', 'reply not delivered after retries', { reason, textLength: text.length }),
    });
    // The bot must be the small account. If the OneBot service is logged in as the owner's own QQ (e.g. it
    // hooked the main account's QQ), the bridge refuses to act through it.
    const checkAccount = async () => {
      const uin = await client.getLoginUin().catch(() => '');
      if (uin && uin === owner) {
        pushFrontendRuntimeError('qq-bridge', 'the OneBot service is logged in as your own QQ (the main account); the bridge stopped', new Error(uin));
        client.stop();
      }
    };
    const reply = (text: string) => {
      if (!client.sendPrivateText(owner, text)) pushFrontendRuntimeLog('qq-bridge', 'reply not sent: not connected');
    };
    const phone = createPhoneOwnerChannel({
      configRef,
      io: {
        channel: 'qq',
        logTag: 'qq-bridge',
        maxVoiceChars: MAX_VOICE_CHARS,
        sendImage: (base64) => client.sendPrivateImage(owner, base64),
        sendText: reply,
        // Her own voice as a QQ voice message.
        sendVoice: async (wavBase64) => client.sendPrivateRecord(owner, wavBase64),
        voiceMode: () => normalizeQqBridgeSettings(configRef.current.settings.qqBridge).voiceReplyMode,
      },
      sendMessage: () => sendMessageRef.current,
    });

    const handleMessage = async (message: OneBotPrivateMessage) => {
      if (message.userId !== owner) {
        pushFrontendRuntimeLog('qq-bridge', 'ignored message from another QQ');
        return;
      }
      try {
        // A voice message is heard like the microphone: the OneBot service gives the audio as WAV,
        // the local speech recognition turns it into text, and from there it is a normal message.
        let text = message.text;
        if (message.voiceFile && !text) {
          text = await transcribePhoneVoice(message.voiceFile);
          if (!text) {
            reply('没听清你的语音，再说一遍或者打字给我？');
            return;
          }
        }
        await phone.handleOwnerMessage({ attachments: () => receivePhoneImages(message.images), text, voice: Boolean(message.voiceFile) });
      } catch (error) {
        pushFrontendRuntimeError('qq-bridge', 'handling a phone message failed', error);
        reply('刚才没处理好这条消息，再发一次试试？');
      }
    };

    // Pictures from the phone become image attachments, as if dropped into the chat window.
    const receivePhoneImages = async (images: OneBotImage[]) => {
      const bridge = window.desktopPetShell?.snowLuma;
      if (!images.length || !bridge?.fetchImage) return [];
      const files: File[] = [];
      for (const image of images.slice(0, MAX_CHAT_IMAGE_ATTACHMENTS)) {
        const url = image.url || await client.getImageUrl(image.file).catch(() => '');
        const result = url ? await bridge.fetchImage(url) : { error: '没有下载地址', ok: false };
        if (!result.ok || !result.dataUrl) {
          pushFrontendRuntimeLog('qq-bridge', 'phone image not received', { error: result.error });
          continue;
        }
        const blob = await (await fetch(result.dataUrl)).blob();
        files.push(new File([blob], `qq-${files.length + 1}.${(result.mimeType ?? 'image/jpeg').split('/')[1] ?? 'jpg'}`, { type: blob.type }));
      }
      return createChatImageAttachmentsFromFiles(files);
    };
    const transcribePhoneVoice = async (voiceFile: string) => {
      const wav = await client.getRecordWavBase64(voiceFile);
      const stt = await resolveConversationSttSettings(configRef.current.settings);
      if ('error' in stt) throw new Error(`本地语音识别不可用：${stt.error}`);
      const text = (await transcribeLocalVoice(wav, stt.settings)).trim();
      pushFrontendRuntimeLog('qq-bridge', 'phone voice transcribed', { textLength: text.length });
      return text;
    };

    // Checked every 30 s: a connection made before QQ logged in (old token) or one SnowLuma stopped
    // answering is replaced on its own, without clicking 测试连接.
    let lastHealth = 'ok';
    const healthTimer = window.setInterval(() => {
      void client.checkHealth().then((health) => {
        if (health !== lastHealth && health !== 'not-connected') pushFrontendRuntimeLog('qq-bridge', health === 'ok' ? 'connection healthy again' : health === 'token-changed' ? 'QQ logged in with a new token: reconnecting' : 'QQ service did not answer: reconnecting');
        if (health !== 'not-connected') lastHealth = health;
      });
    }, HEALTH_CHECK_MS);
    const stopRelay = phone.start();
    // A reload or closing window ends the page without unmounting: close the socket properly
    // so the OneBot service sees a normal goodbye instead of a reset connection.
    const onPageHide = () => client.stop();
    window.addEventListener('pagehide', onPageHide);
    pushFrontendRuntimeLog('qq-bridge', 'bridge started', { url: settings.wsUrl });
    // Others (online learning) can reach the owner while the bridge is on.
    const unregisterPhone = registerPhoneSender('qq', async (text) => client.sendPrivateText(owner, text));

    return () => {
      window.clearInterval(healthTimer);
      unregisterPhone();
      stopRelay();
      window.removeEventListener('pagehide', onPageHide);
      client.stop();
    };
    // Reconnect only when the connection settings change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.enabled, settings.ownerQq, settings.wsUrl, settings.provider, settings.snowLumaDir, accessToken]);
}
