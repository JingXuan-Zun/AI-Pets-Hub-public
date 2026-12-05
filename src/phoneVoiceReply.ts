// Replying to a phone message by voice, decided by her (audit 12-01 item 9, 2026-12-03).
//
// A regex used to decide whether the user asked for a voice reply: "念一下""你开口说" missed it, and
// it only covered the words it listed. A voice message from the phone still gets a voice reply,
// and the regex stays as a quick path; for any other way of asking she calls phone.voice_reply.

/** How long after a phone message her reply still counts as answering it. */
const PHONE_REPLY_WINDOW_MS = 10 * 60_000;

let lastPhoneMessageAt = 0;
let voiceAskedAt = 0;

/** A message came from the phone (QQ / WeChat): called by the bridges. */
export function notePhoneMessage(at = Date.now()) {
  lastPhoneMessageAt = at;
}

/** She decided to answer the current phone message by voice. False when nobody is on the phone. */
export function requestPhoneVoiceReply(now = Date.now()) {
  if (!lastPhoneMessageAt || now - lastPhoneMessageAt > PHONE_REPLY_WINDOW_MS) return false;
  voiceAskedAt = now;
  return true;
}

/** She asked for voice since this phone message came in. */
export function phoneVoiceRequestedSince(messageAt: number) {
  return voiceAskedAt >= messageAt && voiceAskedAt > 0;
}
