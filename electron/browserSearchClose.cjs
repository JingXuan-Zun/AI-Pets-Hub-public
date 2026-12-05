const { requestJson } = require('./browserSearchHttp.cjs');
const { listDevToolsPages } = require('./browserSearchPages.cjs');
const { createDevToolsClient } = require('./browserSearchDevToolsClient.cjs');

// Closing her browser (12-03, user: she said she would close it after use, but had no way to:
// the browser tool could only open, read and switch tabs, and closing a window asks the user
// every time). Only the browser on her debug port is closed: the one this app starts with her
// own data folder, never the user's Chrome. It is closed through DevTools (Browser.close), so it
// also works when it was opened before the app restarted and the process handle is gone.

// 12-05, user: she opened her browser so the user could log in to a social site for her, and
// it closed before the QR code was scanned. A sign-in page is someone waiting, like a video
// playing: the automatic closes leave it open.
const LOGIN_URL = /(?:login|signin|sign-in|sign_in|passport|oauth|authorize|qrcode|\/auth|\/account\/|\/verify)/iu;
const BUSY_SCRIPT = `(() => {
  if ([...document.querySelectorAll('video, audio')].some((media) => !media.paused && !media.ended && media.readyState > 2)) return 'media';
  const visible = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
  if ([...document.querySelectorAll('input[type=password]')].some(visible)) return 'login';
  const text = (document.body?.innerText || '').slice(0, 20000);
  if (/扫码登录|扫一扫登录|二维码登录|扫描二维码|验证码登录|短信登录|手机号登录|密码登录/u.test(text)) return 'login';
  return null;
})()`;

/** 'media' (something plays), 'login' (a sign-in page waits) or null. */
async function busyReason(pages) {
  if (pages.some((page) => page.type !== 'service_worker' && LOGIN_URL.test(String(page.url || '')))) return 'login';
  for (const page of pages) {
    if (!page.webSocketDebuggerUrl || (page.type && page.type !== 'page')) continue;
    let client = null;
    try {
      client = await createDevToolsClient(page.webSocketDebuggerUrl);
      const result = await client.send('Runtime.evaluate', { expression: BUSY_SCRIPT, returnByValue: true });
      if (result?.result?.value === 'media' || result?.result?.value === 'login') return result.result.value;
    } catch {
      // A tab that cannot be asked is not counted as busy.
    } finally {
      client?.close?.();
    }
  }
  return null;
}

/**
 * @param {{ port: number, unlessPlaying?: boolean, closeSession: () => void }} options
 * unlessPlaying: the automatic closes leave it open while a video or song plays in it, or while
 * a sign-in page waits (reason 'login-page').
 */
async function closeHerBrowser({ port, unlessPlaying = false, closeSession }) {
  let version = null;
  try {
    version = await requestJson(`http://127.0.0.1:${port}/json/version`, 1500);
  } catch {
    version = null;
  }
  if (!version?.webSocketDebuggerUrl) {
    return { action: 'close_browser', closed: false, ok: true, reason: 'not-open' };
  }
  if (unlessPlaying) {
    let pages = [];
    try {
      pages = await listDevToolsPages(port);
    } catch {
      pages = [];
    }
    const busy = await busyReason(pages);
    if (busy) {
      return { action: 'close_browser', closed: false, ok: true, reason: busy === 'media' ? 'media-playing' : 'login-page' };
    }
  }
  let client = null;
  try {
    client = await createDevToolsClient(version.webSocketDebuggerUrl);
    // The browser goes away while answering: no reply is expected.
    await Promise.race([client.send('Browser.close').catch(() => null), new Promise((resolve) => setTimeout(resolve, 1500))]);
  } catch (error) {
    return { action: 'close_browser', closed: false, error: error instanceof Error ? error.message : String(error), ok: false };
  } finally {
    client?.close?.();
  }
  // Marked as closed: what she does on her own later does not bring it back; opening a page
  // because the user asked (forceOpen) does.
  closeSession();
  return { action: 'close_browser', closed: true, ok: true };
}

module.exports = { closeHerBrowser };
