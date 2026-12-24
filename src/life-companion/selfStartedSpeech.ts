// When anyone last said something the user did not just ask for: a concern, a remark on the
// screen, a reminder, a finished job, a greeting. Each of those had its own clock and did not
// know about the others, so two could come one on top of the other (outside review 12-24).
//
// Every such line goes through speakCompanionLine, which notes it here. Small talk (a concern,
// a remark on what the user is doing) waits until a moment after the last one. What the user is
// waiting for (reminders, task results, watching along) is never held back, only noted.
//
// The limits per hour and day stay with proactiveSpeechRules: they are about concerns only.

const STORAGE_KEY = 'desktop-pet.self-started-speech.v1';

/** Small talk keeps this distance from the last thing said unasked, by anyone. */
export const SMALL_TALK_GAP_MS = 2 * 60_000;

let lastAt = 0;

/** Also read from storage: the windows of the app each have their own copy of this module. */
export function lastSelfStartedSpeechAt() {
  try {
    const stored = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(stored) ? Math.max(lastAt, stored) : lastAt;
  } catch {
    return lastAt;
  }
}

export function noteSelfStartedSpeech(now = Date.now()) {
  lastAt = now;
  try {
    localStorage.setItem(STORAGE_KEY, String(now));
  } catch {
    // This window still remembers it.
  }
}

/** Someone just said something unasked: small talk waits for the next occasion. */
export function smallTalkMustWait(now = Date.now(), gapMs = SMALL_TALK_GAP_MS) {
  const since = now - lastSelfStartedSpeechAt();
  // A clock set back must not keep her quiet.
  return since >= 0 && since < gapMs;
}
