import { asksToUnlock, describeUnlockOutcome } from '../system-helper/systemHelperTypes';
import type { PlatformCapability } from './platformCapabilityTypes';

// "帮我解锁" (user, 2026-12-08): the user is away, the screen is locked, she unlocks it through the
// system helper with the password saved in Settings. She never sees the password. Only the user's
// own message can ask for it (asksToUnlock): a web page, a plugin or her own idea cannot.

const unlock: PlatformCapability = {
  args: [],
  description: 'Unlock the locked Windows screen with the password the user saved in Settings (you never see it). Use ONLY when the user\'s own latest message asks you to unlock the computer ("帮我解锁", "把电脑解锁"). After it is unlocked you can use the desktop tools as usual.',
  describe: () => '解锁电脑的锁屏',
  group: '电脑',
  id: 'computer.unlock',
  risk: 'read',
  run: async (context) => {
    if (!asksToUnlock(context.request)) {
      return { ok: false, text: '只有用户自己在消息里说“解锁”才能解锁。现在不能解，如果需要，请用户自己说一声。' };
    }
    const bridge = typeof window === 'undefined' ? undefined : window.desktopPetShell?.systemHelper;
    if (!bridge) return { ok: false, text: describeUnlockOutcome('not-running', false) };
    const result = await bridge.unlock();
    return { ok: result.ok, text: describeUnlockOutcome(result.reason, result.ok) };
  },
  title: '解锁电脑',
};

export const UNLOCK_CAPABILITIES: PlatformCapability[] = [unlock];
