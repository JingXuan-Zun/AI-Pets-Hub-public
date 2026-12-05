import { desktopPetShellRuntime } from '../../desktopShellRuntime';
import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import { isChromeDevtoolsServer } from '../../plugins/mcpServerDirectory';
import type { PetConfig } from '../../types';

// "用完自动关浏览器" (12-03, user): she said she would close her browser after use, then left it
// open again and again — a promise in chat is not a habit. So the app does it: when a reply that
// used her browser is done, her browser is closed (not while a video or song plays in it). On by
// default; "浏览器别关" switches it off (settings manifest browser.closeAfterUse).

const BROWSER_USING_ACTIONS = new Set(['open_url', 'read_page', 'focus_tab']);
/** A moment after the reply ends, so a page she just opened is not closed under the last words. */
const CLOSE_DELAY_MS = 1500;

function parsed(argumentsText: string | undefined) {
  try {
    const value = JSON.parse(argumentsText || '{}');
    return value && typeof value === 'object' ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** One tool call: did it use her browser, did it close it? */
export function herBrowserCallKind(call: { arguments?: string; name: string }): 'used' | 'closed' | 'kept' | null {
  const args = parsed(call.arguments);
  if (call.name === 'browser') {
    if (args.action === 'close_browser') return 'closed';
    // She decided the user still needs it (12-05): not closed when the reply ends.
    if (args.action === 'keep_open') return 'kept';
    return BROWSER_USING_ACTIONS.has(String(args.action)) ? 'used' : null;
  }
  if (call.name === 'mcp' && args.action === 'call' && typeof args.server_id === 'string' && isChromeDevtoolsServer(args.server_id)) return 'used';
  return null;
}

export function isCloseAfterUseOn(config: PetConfig) {
  return config.settings.browserCloseAfterUse !== false;
}

/**
 * Called when a reply that used her browser has ended normally, and when she comes back from
 * 上网学习 (12-04: that one never closed it). `asked`: the user told her to close it — then it
 * closes even with the setting off, and even while something plays. `finished`: she was the one
 * using it (上网学习 / watching), so a video she left playing does not keep it open.
 */
export function closeHerBrowserAfterUse(configRef: { current: PetConfig }, options: { asked?: boolean; finished?: boolean; why?: string } = {}) {
  const allowed = () => options.asked || isCloseAfterUseOn(configRef.current);
  if (!desktopPetShellRuntime.isDesktopMode() || !allowed()) return;
  setTimeout(() => {
    if (!allowed()) return;
    const unlessPlaying = !options.asked && !options.finished;
    // automatic: she or the user asked to keep it open (keep_open) wins over this close.
    void Promise.resolve(desktopPetShellRuntime.controlBrowser({ action: 'close_browser', automatic: !options.asked, settings: configRef.current.settings, unlessPlaying }))
      .then((result) => {
        const outcome = result as { closed?: boolean; ok?: boolean; reason?: string } | null;
        pushFrontendRuntimeLog('浏览器', outcome?.closed ? '用完了，关掉了她的浏览器' : '用完了，浏览器没关', { reason: outcome?.reason ?? (outcome?.ok ? '' : 'failed'), why: options.why ?? 'reply' });
      })
      .catch(() => {});
  }, CLOSE_DELAY_MS);
}

/** "把浏览器关了" / "浏览器关掉吧" / "关闭浏览器": the user asks her to close it now. */
const CLOSE_ASK = /(?:关(?:掉|闭|上|了)?|退出|结束)(?:一下)?(?:你的|她的|那个|这个)?(?:浏览器|网页|谷歌|chrome)|(?:浏览器|网页|chrome)(?:也|就|先|都)?(?:给我|帮我)?(?:关(?:掉|闭|上|了)?|退(?:出)?了?)(?![不没])/iu;
// "你怎么没关浏览器" is a complaint, i.e. close it; "别关" is not.
const CLOSE_ASK_NEGATED = /(?:别|不要|不用|先别|不许)(?:关|退)/u;
/**
 * 12-05, user: "打开浏览器，我给你登录账号" — she opened it, and it was closed when her reply
 * ended, before the user could scan the code. The browser is opened FOR the user here: the close
 * after the reply is skipped (the idle backstop still closes it later, not while a sign-in page
 * waits).
 */
const FOR_USER = /登录|登陆|扫码|二维码|验证码|账号|帐号|密码|我(?:来|自己|要)(?:用|操作|弄|点)|^(?:帮我|你)?(?:把|给我)?(?:打开|开一下|开)(?:你的|她的)?浏览器[。！!～~]*$/u;
export function opensHerBrowserForUser(text: string | undefined | null) {
  return FOR_USER.test((text ?? '').trim());
}

export function asksToCloseHerBrowser(text: string | undefined | null) {
  const request = text ?? '';
  return CLOSE_ASK.test(request) && !CLOSE_ASK_NEGATED.test(request) && !/[吗嘛么？?]\s*$/u.test(request.trim());
}
