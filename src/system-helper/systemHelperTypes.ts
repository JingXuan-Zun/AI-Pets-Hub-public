// The system helper service (electron/systemHelperService.cjs, 2026-12-08): what the app knows of it.

export interface SystemHelperStatus {
  ok: boolean;
  /** The Windows service is registered. */
  installed: boolean;
  /** It answers on its pipe. */
  running?: boolean;
  /** A lock-screen password is saved (only the service can read it). */
  hasPassword?: boolean;
  /** The lock / sign-in screen is up right now. */
  locked?: boolean;
  reason?: string;
  state?: string;
  version?: number;
}

/** What she says for each unlock outcome, in plain words. */
export function describeUnlockOutcome(reason: string | undefined, ok: boolean) {
  if (ok) return '解锁了，电脑现在在桌面上。';
  switch (reason) {
    case 'not-locked': return '电脑本来就没锁，不用解锁。';
    case 'no-password': return '还没在设置里存锁屏密码，解不了。让他在电脑的 设置 → 系统 → 锁屏解锁 里存一次（密码不要在聊天里说）。';
    case 'not-running': return '系统助手没有装或没在运行，解不了。要在电脑的 设置 → 系统 → 锁屏解锁 里装一次。';
    case 'still-locked': return '密码输进去了，但还是锁着：可能密码改过了（要在设置里重新存），或者登录方式是 PIN / 指纹。';
    case 'denied': return '系统助手拒绝了这个请求（不是装它的那个 Windows 账号）。';
    default: return '解锁没成功，系统助手出了问题。';
  }
}

/** The user's own message must ask for it: a web page, a plugin or her own idea cannot unlock the computer. */
export function asksToUnlock(request: string | undefined) {
  const text = (request ?? '').trim();
  if (!text) return false;
  if (/(?:别|不要|不用|先别|不许|别给我)\s*(?:帮我)?\s*解锁/u.test(text)) return false;
  return /解锁|解开(?:锁屏|屏幕)|解除锁屏|打开锁屏|登录(?:到)?(?:电脑)?桌面|unlock/iu.test(text);
}
