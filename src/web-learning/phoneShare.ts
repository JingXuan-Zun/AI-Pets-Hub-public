// Reaching the user on the phone when they are away from the computer (online learning, user
// 2026-11-20: finds can go to WeChat, QQ or the chat window). The WeChat and QQ bridges register
// a sender for the owner while they are on; WeChat is tried first, then QQ. A reply from the
// phone comes back into the chat as the user's message, so “可以” there answers her question too.

export type PhoneChannel = 'app' | 'weixin' | 'qq';
export const PHONE_CHANNEL_LABELS: Record<PhoneChannel, string> = { app: '手机 App', qq: 'QQ', weixin: '微信' };

type Sender = (text: string) => Promise<boolean>;
const senders = new Map<PhoneChannel, Sender>();
// Our own app first: no third party in between, and it only takes a message while a phone is connected.
const ORDER: PhoneChannel[] = ['app', 'weixin', 'qq'];

/** Registered by a bridge while it is on; returns the unregister function. */
export function registerPhoneSender(channel: PhoneChannel, send: Sender) {
  senders.set(channel, send);
  return () => { if (senders.get(channel) === send) senders.delete(channel); };
}

// The app the user last wrote from comes first (12-03, user: her question about going online and
// the confirmation questions never reached the phone). With both bridges on, everything went to
// WeChat, whose messages from the pet Tencent may drop without an error, so QQ never got them.
// WeChat-then-QQ only when the user never wrote from either. Kept across restarts.
const LAST_CHANNEL_KEY = 'desktop-pet.phone-last-channel.v1';

/** Called when the owner writes from the phone. */
export function notePhoneChannelUsed(channel: PhoneChannel) {
  try {
    globalThis.localStorage?.setItem(LAST_CHANNEL_KEY, channel);
  } catch { /* the default order then */ }
}

export function lastPhoneChannelUsed(): PhoneChannel | null {
  try {
    const value = globalThis.localStorage?.getItem(LAST_CHANNEL_KEY);
    return value === 'qq' || value === 'weixin' || value === 'app' ? value : null;
  } catch {
    return null;
  }
}

/** Channels that can reach the owner now, the one they last wrote from first. */
export function phoneChannelsAvailable() {
  const last = lastPhoneChannelUsed();
  const order = last ? [last, ...ORDER.filter((channel) => channel !== last)] : ORDER;
  return order.filter((channel) => senders.has(channel));
}

/** Sends to the first channel that takes it; the channel used, or null. */
export async function sendToPhone(text: string): Promise<PhoneChannel | null> {
  const body = text.trim();
  if (!body) return null;
  for (const channel of phoneChannelsAvailable()) {
    const send = senders.get(channel);
    if (!send) continue;
    try {
      if (await send(body)) return channel;
    } catch { /* try the next one */ }
  }
  return null;
}

/** No keyboard or mouse for this long = away (same as proactive chat). */
export const AWAY_AFTER_MS = 10 * 60 * 1000;

export async function isUserAway(readIdleSeconds: () => Promise<unknown> = async () => window.desktopPetShell?.getSystemIdleSeconds?.()) {
  try {
    const seconds = await readIdleSeconds();
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds * 1000 >= AWAY_AFTER_MS;
  } catch {
    return false;
  }
}

// --- The phone relay (audit 12-01, item 2): what she says in the chat goes to the phone not only
// in the 10 minutes after a phone message, but also while something started from the phone is
// still going (a background job, a card waiting for an answer) and whenever the user is away from
// the computer — reminders, finished drawings, things she brings up, confirmation questions, all
// the same way. One channel carries it: WeChat first, then QQ.

/** After a phone message, her replies go to the phone for this long. */
export const RELAY_AFTER_PHONE_MS = 10 * 60 * 1000;
/** Something started from the phone is followed to its end, but not past this. */
export const RELAY_FOLLOW_WORK_MS = 3 * 60 * 60 * 1000;

export type RelayReason = 'phone' | 'work' | 'away';

/** Whether a bridge should pass the chat on to the phone now, and why (null = not). */
export function phoneRelayReason(options: {
  channel: PhoneChannel;
  /** Last message from the owner on this channel (0 = none). */
  lastPhoneMessageAt: number;
  now: number;
  /** Still going: a background job or a waiting confirmation. */
  workOngoing: boolean;
  away: boolean;
  /** Channels that can reach the owner now, preferred first. */
  available?: PhoneChannel[];
}): RelayReason | null {
  const sincePhone = options.lastPhoneMessageAt ? options.now - options.lastPhoneMessageAt : Number.POSITIVE_INFINITY;
  if (sincePhone <= RELAY_AFTER_PHONE_MS) return 'phone';
  if (options.workOngoing && sincePhone <= RELAY_FOLLOW_WORK_MS) return 'work';
  const preferred = (options.available ?? phoneChannelsAvailable())[0];
  if (options.away && preferred === options.channel) return 'away';
  return null;
}

/** Away from the computer, and since when (local idle time). */
export async function readAway(readIdleSeconds: () => Promise<unknown> = async () => window.desktopPetShell?.getSystemIdleSeconds?.()) {
  try {
    const seconds = await readIdleSeconds();
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return { away: false, since: 0 };
    return { away: seconds * 1000 >= AWAY_AFTER_MS, since: Date.now() - seconds * 1000 };
  } catch {
    return { away: false, since: 0 };
  }
}

/** The channel that will carry what she says now, when the user is away (the relay sends it). */
export async function awayRelayChannel(): Promise<PhoneChannel | null> {
  return (await isUserAway()) ? phoneChannelsAvailable()[0] ?? null : null;
}
