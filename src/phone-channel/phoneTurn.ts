// Where a message came from decides where she answers (user, 2026-12-21: "能分清楚我是在电脑上使用
// 还是在手机上使用嘛"). A message from our phone app carries its PhoneTurn through the whole send;
// every chat line made while answering it is noted here. Lines answering the computer are 'pc';
// lines she posts on her own (reminders, greetings) have no origin.

export interface PhoneTurn {
  channel: 'app' | 'qq' | 'weixin';
  /** The app's 电脑也一起播 switch: spoken on the computer too, then on the phone. */
  alsoOnPc?: boolean;
  clientId?: string;
  /** The app knows message ids and live events (it sends the switch); older versions do not. */
  live?: boolean;
}

export type ReplyOrigin = PhoneTurn | 'pc';
/** writing: text still coming; done: text complete; stopped / error: it ended early. */
export type ReplyTextState = 'writing' | 'done' | 'stopped' | 'error';

const MAX_REMEMBERED = 500;
const origins = new Map<string, ReplyOrigin>();
const textStates = new Map<string, ReplyTextState>();
let lastPcMessageAt = 0;

function remember<T>(map: Map<string, T>, id: string, value: T) {
  map.delete(id);
  map.set(id, value);
  if (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value!);
}

export function noteReplyOrigin(messageId: string, turn: PhoneTurn | null | undefined) {
  remember(origins, messageId, turn ?? 'pc');
}

export function replyOrigin(messageId: string): ReplyOrigin | undefined {
  return origins.get(messageId);
}

export function noteReplyText(messageId: string, state: ReplyTextState) {
  remember(textStates, messageId, state);
}

/** Undefined for lines posted whole (nothing is being written). */
export function replyTextState(messageId: string) {
  return textStates.get(messageId);
}

/** The user typed or said something at the computer. */
export function notePcMessage(at = Date.now()) {
  lastPcMessageAt = at;
}

export function lastPcMessage() {
  return lastPcMessageAt;
}

/** Answered on the phone only: the computer stays silent. */
export function isPhoneOnlyTurn(turn: PhoneTurn | null | undefined) {
  return turn?.channel === 'app' && turn.live === true && !turn.alsoOnPc;
}
