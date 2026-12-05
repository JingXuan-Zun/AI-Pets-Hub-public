// Her browser closes by itself after it has not been used for a while (12-04, user: she said it
// was closed, but it was still open). Replies close it when they used it, but other things open
// it too: 上网学习, watching a video with the user, finding a picture to send, plugins. This is the
// one place every use goes through, so it is the backstop: after IDLE_CLOSE_MS with no use it is
// closed, unless a video or song plays in it or a sign-in page waits (then it looks again later). Off with the same switch
// as the close after a reply (settings.browserCloseAfterUse === false).

const { closeHerBrowser } = require('./browserSearchClose.cjs');
const { normalizeBrowserControlAction, resolveDebugPort } = require('./browserSearchRules.cjs');

const IDLE_CLOSE_MS = 5 * 60 * 1000;
/** Looking does not count as using: these do not restart the wait. */
const NOT_USE = new Set(['close_browser', 'status', 'list_tabs', 'fetch_image']);

// globalThis: a wall-clock wait of minutes, kept apart from the short page-load waits (the
// browser smokes replace `setTimeout` to fast-forward those).
function createHerBrowserIdleClose({ close, delayMs = IDLE_CLOSE_MS, log = () => {}, setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout }) {
  let timer = null;
  let lastSettings = {};

  function stop() {
    if (timer) clearTimer(timer);
    timer = null;
  }

  function arm() {
    stop();
    if (lastSettings?.browserCloseAfterUse === false) return;
    timer = setTimer(async () => {
      timer = null;
      if (lastSettings?.browserCloseAfterUse === false) return;
      let result = null;
      try {
        result = await close(lastSettings);
      } catch (error) {
        log('her browser idle close failed', { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      if (result?.reason === 'media-playing' || result?.reason === 'login-page' || result?.reason === 'kept-open') arm();
      else if (result?.closed) log('her browser was idle, closed it', { idleMs: delayMs });
    }, delayMs);
    timer?.unref?.();
  }

  /** After every browser action. */
  function noteAction(action, settings) {
    if (action === 'close_browser') {
      stop();
      return;
    }
    if (!action || NOT_USE.has(action)) return;
    lastSettings = settings || {};
    arm();
  }

  return { noteAction, stop };
}

const MAX_KEEP_MINUTES = 240;

function actionOf(request) {
  try {
    return normalizeBrowserControlAction(request?.action ?? request?.browserAction ?? request?.operation);
  } catch {
    return null;
  }
}

/** The browser service's control and search, each use noted (browserSearchService.cjs). */
// 12-05, user: rather than only code guessing, she decides. keep_open (her browser tool) means
// the user still needs it — to log in, scan a code, look at a page: until then no automatic close
// (after a reply, after 上网学习, the idle backstop). A close the user asked for still closes, and
// clears it.
function withHerBrowserIdleClose({ closeSession, dispatch, log, search, now = () => Date.now() }) {
  let keepUntil = 0;
  const kept = () => keepUntil > now();
  const idleClose = createHerBrowserIdleClose({
    close: (settings) => (kept() ? { closed: false, ok: true, reason: 'kept-open' } : closeHerBrowser({ closeSession, port: resolveDebugPort(settings.browserSearchDebugPort), unlessPlaying: true })),
    log: (message, details) => log?.(message, details),
  });
  return {
    async control(request = {}, settings = {}) {
      const action = actionOf(request);
      if (action === 'keep_open') {
        const minutes = Math.min(MAX_KEEP_MINUTES, Math.max(1, Number(request?.minutes) || 30));
        keepUntil = now() + minutes * 60_000;
        log?.('her browser kept open', { minutes, reason: String(request?.reason || '').slice(0, 60) });
        idleClose.noteAction('keep_open', settings);
        return { action, keptUntil: keepUntil, minutes, ok: true };
      }
      if (action === 'close_browser' && request?.automatic && kept()) return { action, closed: false, ok: true, reason: 'kept-open' };
      if (action === 'close_browser') keepUntil = 0;
      const result = await dispatch(request, settings);
      idleClose.noteAction(action, settings);
      return result;
    },
    async search(query, settings = {}) {
      const result = await search(query, settings);
      idleClose.noteAction('search_web', settings);
      return result;
    },
    stop: idleClose.stop,
  };
}

module.exports = { createHerBrowserIdleClose, IDLE_CLOSE_MS, withHerBrowserIdleClose };
