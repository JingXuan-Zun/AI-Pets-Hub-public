import { frameChangeShare, isFrameUnchanged, SCREEN_WATCH_CHANGE } from '../src/life-companion/screen-watch/screenWatchChange';
import assert from 'node:assert/strict';
import {
  classifyLifeCompanionActivity,
  isDesktopPetForeground,
} from '../src/life-companion/screen-watch/lifeCompanionActivity';
import { isScreenWatchAcceptance, isScreenWatchRefusal } from '../src/life-companion/screen-watch/screenWatchRefusal';
import { buildActivityLineInstruction, buildWatchCommentInstruction } from '../src/life-companion/screen-watch/screenWatchComment';
import { normalizeLifeCompanionSettings } from '../src/life-companion/lifeCompanionSettings';
import { readableScreenWatchSummary, runScreenWatchLook } from '../src/life-companion/screen-watch/screenWatchLook';
import { screenWatchGaps } from '../src/hooks/useLifeCompanionScreenWatch';
import { pickScreenWatchSource } from '../src/life-companion/screen-watch/screenWatchCapture';
import { keepLiveScreenWatchConsent } from '../src/life-companion/screen-watch/screenWatchConsentMerge';
import type { PetConfig } from '../src/types';

// Saying no in chat stops watching.
for (const text of ['你不用看了', '不准看了！', '别看了', '别盯着我屏幕', '不许再看', '停止观看', '你先别看', '看够了吧', '不想让你看', '断开观看']) {
  assert.ok(isScreenWatchRefusal(text), `refusal: ${text}`);
}
// Ordinary uses of 看 do not.
for (const text of ['你看这个怎么样', '我在看电影', '你看看吗', '帮我看一下这段代码', '今天看了一本书', '看起来不错', '好看吗']) {
  assert.ok(!isScreenWatchRefusal(text), `not a refusal: ${text}`);
}
assert.ok(isScreenWatchRefusal('不用了，你别看了'), 'a refusal still wins over a nearby invitation word');

// Short yes right after the character asked.
for (const text of ['好', '好呀～', '可以', '嗯嗯', 'OK', '你看吧', '当然可以！']) assert.ok(isScreenWatchAcceptance(text), `accept: ${text}`);
for (const text of ['好累啊', '可以帮我写个代码吗', '不可以']) assert.ok(!isScreenWatchAcceptance(text), `not accept: ${text}`);

// Rough activity from the foreground app.
assert.equal(classifyLifeCompanionActivity('chrome.exe', '哔哩哔哩 - 番剧')?.kind, 'video', 'a video site in a browser is video');
assert.equal(classifyLifeCompanionActivity('Code.exe', 'app.ts - Visual Studio Code')?.kind, 'code');
assert.equal(classifyLifeCompanionActivity('steam.exe', 'Steam')?.kind, 'game');
assert.equal(classifyLifeCompanionActivity('cloudmusic.exe', '网易云音乐')?.kind, 'music');
assert.equal(classifyLifeCompanionActivity('WeChat.exe', '微信')?.kind, 'chat');
assert.equal(classifyLifeCompanionActivity('chrome.exe', 'Google')?.kind, 'browser');
assert.equal(classifyLifeCompanionActivity('claude', 'Claude')?.kind, 'ai', 'AI assistants count as an activity');
assert.equal(classifyLifeCompanionActivity('Code.exe', 'Copilot Chat - Visual Studio Code')?.kind, 'code', 'an IDE stays code even with an AI panel');
assert.equal(classifyLifeCompanionActivity('notepad.exe', '无标题'), null, 'unknown apps are not guessed');
assert.ok(isDesktopPetForeground('electron.exe', '控制中心'), 'the pet window itself is not user activity');

// Prompts stay in character and ask to watch only when told to.
const activity = classifyLifeCompanionActivity('steam.exe', 'Steam')!;
assert.match(buildActivityLineInstruction(activity, true), /要不要让你看看/u);
assert.doesNotMatch(buildActivityLineInstruction(activity, false), /要不要让你看看/u);
assert.match(buildWatchCommentInstruction('一个游戏画面', activity), /SKIP/u, 'the character may stay quiet');

// Consent is a persisted setting that defaults to off.
assert.equal(normalizeLifeCompanionSettings({}).screenWatchConsented, false);
assert.equal(normalizeLifeCompanionSettings({ screenWatchConsented: true }).screenWatchConsented, true);

// The recognizer's JSON is reduced to readable text.
assert.equal(readableScreenWatchSummary('{"summary":"在打对战游戏","primaryAction":"无需点击","readableText":[]}'), '在打对战游戏');
assert.equal(readableScreenWatchSummary('一段普通文字'), '一段普通文字');

// User intervals are clamped to the slider ranges, with shorter defaults.
const defaults = normalizeLifeCompanionSettings({});
assert.equal(defaults.desktopActivityAwarenessIntervalMinutes, 15);
assert.equal(defaults.screenWatchIntervalSeconds, 300);
assert.equal(normalizeLifeCompanionSettings({ desktopActivityAwarenessIntervalMinutes: 0 }).desktopActivityAwarenessIntervalMinutes, 1);
assert.equal(normalizeLifeCompanionSettings({ screenWatchIntervalSeconds: 5 }).screenWatchIntervalSeconds, 30);
assert.equal(normalizeLifeCompanionSettings({ screenWatchIntervalSeconds: 99999 }).screenWatchIntervalSeconds, 900);

// A shorter watch interval really looks and speaks more often.
const fast = screenWatchGaps(30); const slow = screenWatchGaps(600);
assert.equal(fast.maxLook, 30_000);
assert.ok(fast.minLook <= fast.maxLook && fast.minLook >= 20_000, 'a window switch looks sooner, but not instantly');
assert.equal(fast.comment, 30_000, 'with a short interval the character may speak each interval');
assert.equal(slow.comment, 180_000, 'remarks stay at most every 3 minutes for long intervals');

// A settings draft must not silently undo a disconnect made from the pet.
const withConsent = (on: boolean) => ({ settings: { lifeCompanion: { screenWatchConsented: on } } }) as unknown as PetConfig;
assert.equal(keepLiveScreenWatchConsent(withConsent(true), withConsent(true), withConsent(false)).settings.lifeCompanion.screenWatchConsented, false,
  'saving an untouched draft keeps the live disconnect');
assert.equal(keepLiveScreenWatchConsent(withConsent(true), withConsent(false), withConsent(false)).settings.lifeCompanion.screenWatchConsented, true,
  'turning it on in settings still wins');
assert.equal(keepLiveScreenWatchConsent(withConsent(false), withConsent(true), withConsent(true)).settings.lifeCompanion.screenWatchConsented, false,
  'turning it off in settings still wins');

// Only the window in front, matched by handle: the user agreed to that, not to the whole screen (12-24).
const screen1 = { bounds: { height: 1440, width: 2560, x: 0, y: 0 }, displayId: 'd1', id: 'screen:0:0', name: '屏幕 1', type: 'screen' };
const screen2 = { bounds: { height: 1440, width: 3440, x: 2560, y: 0 }, displayId: 'd2', id: 'screen:1:0', name: '屏幕 2', type: 'screen' };
const chatgpt = { bounds: { height: 1188, width: 1695, x: 434, y: 99 }, id: 'window:394970:0', name: 'ChatGPT', type: 'window' };
const duplicateTitle = { bounds: { height: 600, width: 800, x: 0, y: 0 }, id: 'window:111:0', name: 'ChatGPT', type: 'window' };
const overlay = { bounds: { height: 1440, width: 6000, x: 0, y: 0 }, id: 'window:222:0', name: 'Weixin', type: 'window' };
const sources = [screen1, screen2, duplicateTitle, chatgpt, overlay] as DesktopPetCaptureSourceLike[];
assert.equal(pickScreenWatchSource(sources, { displayId: 'd1', hwnd: 394970, title: 'ChatGPT' })?.id, 'window:394970:0', 'matched by window handle');
assert.equal(pickScreenWatchSource(sources, { displayId: 'd2', hwnd: 222, nativeBounds: overlay.bounds, title: 'Weixin' }), null, 'an all-monitor overlay is not looked at');
assert.equal(pickScreenWatchSource(sources, { displayId: 'd2', hwnd: 999, nativeBounds: { height: 700, width: 900, x: 2600, y: 50 }, title: '未知' }), null, 'an unknown window: no whole screen instead');
assert.equal(pickScreenWatchSource(sources, { displayId: 'd1', hwnd: 999, title: 'ChatGPT' }), null, 'another window with the same title is not the one in front');
assert.equal(pickScreenWatchSource(sources, { title: 'ChatGPT' }), null, 'without a handle, two windows with that title decide nothing');
assert.equal(pickScreenWatchSource(sources, { title: 'Weixin' }), null, 'an overlay is not looked at by title either');
assert.equal(pickScreenWatchSource(sources, { displayId: 'd2', hwnd: 999, nativeBounds: screen2.bounds, title: '全屏游戏' })?.id, 'screen:1:0', 'a full-screen game fills its screen: the screen shows only that');
assert.equal(pickScreenWatchSource(sources, { displayId: 'gone', hwnd: 999, nativeBounds: screen1.bounds, title: '全屏游戏' }), null, 'an unknown screen is not guessed');

assert.equal(pickScreenWatchSource([screen1, { ...overlay, bounds: null }] as DesktopPetCaptureSourceLike[], { displayId: 'd1', hwnd: 222, nativeBounds: overlay.bounds }), null, 'the size the shell read counts when the source has none');

// Disconnecting at any moment of a look: no later step starts, nothing is said (12-24).
type LookOptions = Parameters<typeof runScreenWatchLook>[0];
async function lookStoppedDuring(step: string | null, mayComment: () => boolean = () => true) {
  const session = new AbortController();
  const ran: string[] = [];
  const pass = <T,>(name: string, value: T) => async () => { ran.push(name); if (name === step) session.abort(); return value; };
  const steps = {
    capture: pass('capture', { imageDataUrl: 'data:image/png;base64,AA==', sourceLabel: '窗口' }),
    comment: pass('comment', '这个好看'),
    post: () => { ran.push('post'); return true; },
    recognize: pass('recognize', '在看视频'),
    thumb: pass('thumb', new Uint8Array(4)),
  } as unknown as LookOptions['steps'];
  const look = await runScreenWatchLook({ activeWindow: {}, activity: null, mayComment, config: { settings: {} } as PetConfig, signal: session.signal, steps });
  return { ran, status: look.status };
}

// Wake-on-change: same picture → no vision call; a real change (scrolling, a video) → look.
const page = new Uint8Array(48 * 48).fill(200);
const cursor = page.slice(); for (let i = 0; i < 20; i += 1) cursor[1000 + i] = 20;
const scrolled = page.map((value, index) => (Math.floor(index / 48) % 6 < 3 ? 40 : value));
assert.equal(isFrameUnchanged(cursor, page), true, 'a blinking cursor is not a change');
assert.equal(isFrameUnchanged(scrolled, page), false, 'scrolled text is a change');
assert.equal(isFrameUnchanged(page, null), false, 'no earlier look → look');
assert.ok(frameChangeShare(scrolled, page) > SCREEN_WATCH_CHANGE.minShare);

void (async () => {
  const order = ['capture', 'thumb', 'recognize', 'comment'];
  // A look takes seconds: something else she said meanwhile keeps the remark back (12-24).
  let asked = 0;
  assert.deepEqual(await lookStoppedDuring(null, () => { asked += 1; return asked === 1; }), { ran: order, status: 'quiet' }, 'the gap is checked again before she says it');
  assert.deepEqual(await lookStoppedDuring(null, () => false), { ran: order.slice(0, 3), status: 'quiet' }, 'no remark is thought of while she must wait');
  assert.deepEqual(await lookStoppedDuring(null), { ran: [...order, 'post'], status: 'commented' });
  for (const [index, step] of order.entries()) {
    assert.deepEqual(await lookStoppedDuring(step), { ran: order.slice(0, index + 1), status: 'stopped' }, `disconnected during ${step}`);
  }
  console.log('life companion screen watch smoke ok');
})().catch((error) => { console.error(error); process.exitCode = 1; });
