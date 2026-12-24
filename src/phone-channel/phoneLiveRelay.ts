import { stripMessageDiagrams } from '../components/chat/message/messageDiagrams';
import { buildVisibleCharacterReplyText } from '../components/chat/characterToolProtocol';
import { formatQqReply, formatQqReplyText, isSpokenApprovalQuestion } from './phoneReplyRelay';
import type { ChatMessage } from '../types';
import { replyOrigin, replyTextState } from './phoneTurn';

// Our own phone app shows her reply while it is being written (2026-12-21). QQ and WeChat can only
// take finished messages (qqBridgeRelay.ts); the app gets, per chat message and always with its id:
//   reply_stream  the whole text so far, a few times a second
//   reply         the final text (same id: the app replaces the bubble)
//   reply_end     it was stopped or failed
//   image         pictures and stickers, each with its own id
//   activity      what she is doing now (thinking, a step, waiting for a yes)
// Format agreed with the app: docs/idea-inbox/phone-app-slow-duplicate-20261221.md.

export type PhonePush = (event: string, data: Record<string, unknown>) => void;

export const STREAM_INTERVAL_MS = 200;
const MAX_TRACKED = 300;
const ASKS = ['{request}，可以吗？', '{request}，行吗？', '{request}，好不好？'];

/** The part of a half-written reply that is safe to show: no markers, nothing half-open at the end. */
export function streamingText(raw: string) {
  let text = buildVisibleCharacterReplyText(raw, '');
  // A diagram still being written: hidden until it is complete.
  const fences = text.match(/```/gu)?.length ?? 0;
  if (fences % 2) text = text.slice(0, text.lastIndexOf('```'));
  text = formatQqReplyText(stripMessageDiagrams(text));
  // "【情绪:害" may become a marker, "<" a tag.
  return text.replace(/(?:【|\[|<)[^】\]>\n]{0,90}$/u, '').replace(/\*+$/u, '').trimEnd();
}

/** The question for a confirmation, at once: writing it in her manner took another model call. */
export function shortApprovalQuestion(approval: { irreversible?: boolean; title: string }, first: boolean, random: () => number = Math.random) {
  const request = approval.title.trim().replace(/[？?。！!]+$/u, '') || '这一步我来做';
  const ask = (ASKS[Math.floor(random() * ASKS.length)] ?? ASKS[0]).replace('{request}', request);
  if (approval.irreversible) return `${ask}这一步做了就撤不回来。`;
  return first ? `${ask}（回“今天都好”，今天就不再问你）` : ask;
}

interface Tracked { ended: boolean; finalText: string; images: Set<string>; lastAt: number; lastText: string; seq: number; stickers: boolean }

export interface LiveRelayContext {
  /** Whether this line belongs on the phone. */
  allow: (message: ChatMessage) => boolean;
  /** The app version understands ids and live events; an older one only gets finished replies. */
  live: boolean;
  now: number;
  since: number;
}

export function createPhoneLiveRelay({ isFinished, onFinalText, onQuestion, push, sendSticker }: {
  /** Stickers and inline kaomoji are resolved (reply.finished). */
  isFinished: (messageId: string) => boolean;
  /** The reply's text is final: her voice says what it has not said yet. */
  onFinalText?: (message: ChatMessage, speechText: string) => void;
  onQuestion?: (id: string, text: string, petId: string | null) => void;
  push: PhonePush;
  sendSticker: (assetId: string, messageId: string) => void;
}) {
  const tracked = new Map<string, Tracked>();
  const asked = new Set<string>();
  let activity = 'idle|';

  const entry = (id: string) => {
    let item = tracked.get(id);
    if (!item) {
      item = { ended: false, finalText: '', images: new Set(), lastAt: 0, lastText: '', seq: 0, stickers: false };
      tracked.set(id, item);
      if (tracked.size > MAX_TRACKED) tracked.delete(tracked.keys().next().value!);
    }
    return item;
  };
  const head = (message: ChatMessage) => {
    const origin = replyOrigin(message.id);
    return {
      messageId: message.id,
      mode: message.chatMode === 'group' ? 'group' : 'single',
      petId: message.petId ?? null,
      v: 1,
      ...(origin && origin !== 'pc' && origin.clientId ? { clientId: origin.clientId } : {}),
    };
  };

  /** Sends the activity only when it changes. */
  const setActivity = (kind: 'thinking' | 'tool' | 'waiting_approval' | 'idle', label = '') => {
    const next = `${kind}|${label}`;
    if (next === activity) return;
    activity = next;
    push('activity', { at: Date.now(), kind, label, v: 1 });
  };

  const relayCard = (message: ChatMessage) => {
    const pending = message.agentLoopRun?.pendingApproval;
    if (!pending?.id || asked.has(pending.id)) return;
    const text = shortApprovalQuestion(pending, asked.size === 0);
    asked.add(pending.id);
    const id = `ask-${pending.id}`;
    push('reply', { ...head(message), at: Date.now(), messageId: id, text });
    onQuestion?.(id, text, message.petId ?? null);
  };

  const relayReply = (message: ChatMessage, context: LiveRelayContext) => {
    const item = entry(message.id);
    const state = replyTextState(message.id);
    if (state === 'writing') {
      if (!context.live || context.now - item.lastAt < STREAM_INTERVAL_MS) return;
      const text = streamingText(message.text ?? '');
      if (!text || text === item.lastText) return;
      Object.assign(item, { lastAt: context.now, lastText: text, seq: item.seq + 1 });
      push('reply_stream', { ...head(message), at: context.now, seq: item.seq, text });
      return;
    }
    if (item.ended) return;
    const finished = state === undefined || isFinished(message.id);
    const cut = state === 'stopped' || state === 'error';
    // An app that cannot replace a bubble gets the reply once, when everything is resolved.
    if (!context.live && !finished && !cut) return;
    const reply = formatQqReply(message);
    if (reply.text && reply.text !== item.finalText) {
      const first = !item.finalText;
      item.finalText = reply.text;
      push('reply', { ...head(message), at: Date.now(), text: reply.text });
      if (first && !cut) onFinalText?.(message, reply.speechText);
    }
    (message.attachments ?? []).forEach((attachment, index) => {
      if (attachment.kind !== 'image' || !attachment.dataUrl) return;
      const id = `${message.id}:img${index}`;
      if (item.images.has(id)) return;
      item.images.add(id);
      push('image', { at: Date.now(), base64: attachment.dataUrl.replace(/^data:[^,]*,/u, ''), id, messageId: message.id, v: 1 });
    });
    if (cut) {
      push('reply_end', { at: Date.now(), messageId: message.id, status: state, v: 1 });
      item.ended = true;
      return;
    }
    if (finished && !item.stickers) {
      item.stickers = true;
      item.ended = true;
      reply.stickerAssetIds.forEach((assetId) => sendSticker(assetId, message.id));
    }
  };

  /** Sends what is new since the last call. */
  const flush = (messages: ChatMessage[], context: LiveRelayContext) => {
    for (const message of messages) {
      if (message.role !== 'model' || !message.id || (message.createdAt ?? 0) < context.since) continue;
      if (isSpokenApprovalQuestion(message.id) || !context.allow(message)) continue;
      if (message.agentLoopRun) relayCard(message);
      else relayReply(message, context);
    }
  };

  /** What she is doing for the phone right now, read from the running task card. */
  const flushActivity = (messages: ChatMessage[], working: boolean) => {
    const card = [...messages].reverse().find((message) => {
      const origin = message.agentLoopRun ? replyOrigin(message.id) : undefined;
      return Boolean(origin && origin !== 'pc' && origin.channel === 'app' && (message.agentLoopRun?.status === 'running' || message.agentLoopRun?.pendingApproval));
    })?.agentLoopRun;
    if (card?.pendingApproval) setActivity('waiting_approval', card.pendingApproval.title);
    else if (!working) setActivity('idle');
    else {
      const step = [...(card?.steps ?? [])].reverse().find((item) => item.status === 'running');
      if (step) setActivity('tool', step.text);
      else setActivity('thinking');
    }
  };

  return { flush, flushActivity };
}
