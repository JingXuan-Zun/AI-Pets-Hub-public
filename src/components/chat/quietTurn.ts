import { desktopPetChatStore } from '../../chatStore';
import { isVoiceOutputActive } from '../../voice/voiceOutputActivity';

const MAX_WAIT_MS = 60_000;
const HOLD_MS = 500;

/** Resolves true once nothing is being written or said for a moment, false when that takes too long. */
export async function waitForQuietTurn(maxWaitMs = MAX_WAIT_MS) {
  const deadline = Date.now() + maxWaitMs;
  let quietSince: number | null = null;
  for (;;) {
    const { isSpeaking, isTyping } = desktopPetChatStore.getState();
    if (isTyping || isSpeaking || isVoiceOutputActive()) quietSince = null;
    else quietSince ??= Date.now();
    if (quietSince !== null && Date.now() - quietSince >= HOLD_MS) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => { globalThis.setTimeout(resolve, 100); });
  }
}
