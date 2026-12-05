// 12-03 (user): she said she would close her browser after use but had no way to. Now the browser
// tool can close it (no card: it is her own window), and a reply that used it closes it when done.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { asksToCloseHerBrowser, herBrowserCallKind, isCloseAfterUseOn, opensHerBrowserForUser } from '../src/agent/conversation/herBrowserAfterUse';
import '../src/settings-manifest/coreSettingDefinitions';
import { findSettings, getSetting } from '../src/settings-manifest/settingsManifest';
import { DEFAULT_CONFIG } from '../src/constants';

const require = createRequire(import.meta.url);
const { normalizeBrowserControlAction } = require('../electron/browserSearchRules.cjs');
const { closeHerBrowser } = require('../electron/browserSearchClose.cjs');
const { createHerBrowserIdleClose, withHerBrowserIdleClose } = require('../electron/browserSearchIdleClose.cjs');

assert.equal(normalizeBrowserControlAction('close_browser'), 'close_browser');
assert.equal(normalizeBrowserControlAction('close'), 'close_browser');

assert.equal(herBrowserCallKind({ arguments: '{"action":"open_url","url":"https://a.b"}', name: 'browser' }), 'used');
assert.equal(herBrowserCallKind({ arguments: '{"action":"read_page"}', name: 'browser' }), 'used');
assert.equal(herBrowserCallKind({ arguments: '{"action":"close_browser"}', name: 'browser' }), 'closed');
assert.equal(herBrowserCallKind({ arguments: '{"action":"status"}', name: 'browser' }), null, 'only looking does not count');
assert.equal(herBrowserCallKind({ arguments: '{"url":"https://a.b"}', name: 'open_url' }), null, 'the user\'s own browser is never closed');

assert.equal(isCloseAfterUseOn(DEFAULT_CONFIG), true, 'on by default');
assert.equal(isCloseAfterUseOn({ ...DEFAULT_CONFIG, settings: { ...DEFAULT_CONFIG.settings, browserCloseAfterUse: false } }), false);
assert.ok(findSettings('浏览器别关').some((item) => item.id === 'browser.closeAfterUse'));
assert.equal(getSetting('browser.closeAfterUse')!.write(DEFAULT_CONFIG, false).settings.browserCloseAfterUse, false);

// Nothing listening on the port: nothing to close, and the session is not marked closed by hand.
let marked = false;
const result = await closeHerBrowser({ closeSession: () => { marked = true; }, port: 1 });
assert.deepEqual([result.ok, result.closed, result.reason, marked], [true, false, 'not-open', false]);

// 12-04: the user said to close it, she said it was closed, it was not. Now the app closes it.
for (const ask of ['把浏览器关了', '浏览器关掉吧', '关闭浏览器', '帮我把你的浏览器关一下', '你怎么没关浏览器', '浏览器也关了', '关掉浏览器，谢谢']) assert.equal(asksToCloseHerBrowser(ask), true, ask);
for (const other of ['浏览器别关', '不要关浏览器', '浏览器关了吗？', '打开浏览器', '浏览器好卡', '关灯']) assert.equal(asksToCloseHerBrowser(other), false, other);

// 12-05: opened for the user (to log in, scan a code): not closed when her reply ends.
for (const ask of ['打开浏览器，我给你登录账号', '打开你的浏览器', '帮我打开浏览器', '我扫码登录一下', '把小红书的二维码打开']) assert.equal(opensHerBrowserForUser(ask), true, ask);
for (const task of ['打开浏览器帮我查下天气', '去b站搜一下这首歌', '帮我看看这个网页说了什么']) assert.equal(opensHerBrowserForUser(task), false, task);

// The backstop: unused for a while (whatever opened it), it is closed; a playing video waits.
{
  const timers: Array<() => Promise<void> | void> = [];
  const closes: unknown[] = [];
  let answer: { closed?: boolean; reason?: string } = { reason: 'media-playing' };
  const idle = createHerBrowserIdleClose({
    clearTimer: () => { timers.length = 0; },
    close: async (settings: unknown) => { closes.push(settings); return answer; },
    delayMs: 1000,
    setTimer: (callback: () => void) => { timers.length = 0; timers.push(callback); return 1; },
  });
  idle.noteAction('status', {});
  assert.equal(timers.length, 0, 'looking is not using');
  idle.noteAction('open_url', { browserSearchDebugPort: 9222 });
  assert.equal(timers.length, 1);
  await timers.shift()!();
  assert.equal(closes.length, 1);
  assert.equal(timers.length, 1, 'something plays in it: look again later');
  answer = { reason: 'login-page' };
  await timers.shift()!();
  assert.equal(timers.length, 1, 'a sign-in page waits: look again later');
  answer = { closed: true };
  await timers.shift()!();
  assert.deepEqual([closes.length, timers.length], [3, 0]);
  idle.noteAction('read_page', {});
  idle.noteAction('close_browser', {});
  assert.equal(timers.length, 0, 'closed by her or the user: nothing waits');
  idle.noteAction('open_url', { browserCloseAfterUse: false });
  assert.equal(timers.length, 0, 'the switch "浏览器别关" turns it off too');
}
// 12-05: she decides — keep_open holds off every automatic close; a close the user asked for wins.
{
  assert.equal(normalizeBrowserControlAction('keep_open'), 'keep_open');
  assert.equal(herBrowserCallKind({ arguments: '{"action":"keep_open","minutes":30}', name: 'browser' }), 'kept');
  let clock = 1_000_000;
  const dispatched: string[] = [];
  const wrapped = withHerBrowserIdleClose({
    closeSession: () => {},
    dispatch: async (request: { action: string }) => { dispatched.push(request.action); return { action: request.action, closed: true, ok: true }; },
    now: () => clock,
    search: async () => ({ ok: true }),
  });
  const kept = await wrapped.control({ action: 'keep_open', minutes: 30, reason: '等用户扫码登录' }, {});
  assert.deepEqual([kept.ok, kept.minutes], [true, 30]);
  assert.equal((await wrapped.control({ action: 'close_browser', automatic: true, unlessPlaying: true }, {})).reason, 'kept-open', 'the close after a reply waits');
  assert.equal(dispatched.length, 0);
  clock += 31 * 60_000;
  assert.equal((await wrapped.control({ action: 'close_browser', automatic: true }, {})).closed, true, 'after the time she gave, it closes again');
  await wrapped.control({ action: 'keep_open', minutes: 9999 }, {});
  assert.equal((await wrapped.control({ action: 'close_browser' }, {})).closed, true, '"把浏览器关了" always closes');
  assert.equal((await wrapped.control({ action: 'close_browser', automatic: true }, {})).closed, true, 'and the keep is gone');
  wrapped.stop();
}
console.log('her browser close smoke ok');
