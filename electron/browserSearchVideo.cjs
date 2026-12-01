const { createDevToolsClient } = require('./browserSearchDevToolsClient.cjs');
const { formatBrowserPage } = require('./browserSearchPages.cjs');

// Watching a video in her own browser while she learns (web learning, 2026-11-20): the page's
// first <video> is read and controlled with fixed snippets only (no free-form script from the
// model): its state and the subtitle line on screen, mute+play / pause / subtitles on / speed /
// skip an ad, and a picture of just the video area. Muted on purpose: the user hears nothing.

const STATE_SCRIPT = `(() => {
  const video = document.querySelector('video');
  const player = document.querySelector('#movie_player, .html5-video-player');
  const captions = [...document.querySelectorAll('.ytp-caption-segment, .bpx-player-subtitle-panel-text, .bili-subtitle-x-subtitle-panel-text')].map((node) => node.textContent.trim()).filter(Boolean).join(' ');
  const title = (document.querySelector('h1.ytd-watch-metadata, h1.title, h1') || {}).textContent || document.title || '';
  if (!video) return { found: false, title: title.trim() };
  return {
    ad: Boolean(player && player.classList.contains('ad-showing')),
    captions,
    currentTime: Math.round(video.currentTime * 10) / 10,
    duration: Number.isFinite(video.duration) ? Math.round(video.duration) : 0,
    ended: video.ended,
    found: true,
    muted: video.muted,
    paused: video.paused,
    rate: video.playbackRate,
    subtitlesOn: (() => { const button = document.querySelector('.ytp-subtitles-button'); return button ? button.getAttribute('aria-pressed') === 'true' : null; })(),
    title: title.trim(),
  };
})()`;

const CONTROL_SCRIPTS = {
  mute_play: `(async () => { const v = document.querySelector('video'); if (!v) return false; v.muted = true; try { await v.play(); } catch {} return !v.paused; })()`,
  pause: `(() => { const v = document.querySelector('video'); if (!v) return false; v.pause(); return v.paused; })()`,
  subtitles_on: `(() => { const b = document.querySelector('.ytp-subtitles-button'); if (!b) return null; if (b.getAttribute('aria-pressed') !== 'true') b.click(); return true; })()`,
  skip_ad: `(() => { const b = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern'); if (!b) return false; b.click(); return true; })()`,
};

function rateScript(rate) {
  const safe = Math.min(2, Math.max(0.5, Number(rate) || 1));
  return `(() => { const v = document.querySelector('video'); if (!v) return false; v.playbackRate = ${safe}; return v.playbackRate; })()`;
}

// Search pages read as text lose their links: the video links on the page, with titles (YouTube
// watch pages, B站 video pages), so she can pick one to watch.
// One video has several links (thumbnail, title, channel): the best title wins; text that is
// only a duration ("4:57 正在播放") is not a title.
const LINKS_SCRIPT = `(() => {
  const best = new Map();
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.href;
    if (!/youtube\\.com\\/watch\\?v=|youtu\\.be\\/|bilibili\\.com\\/video\\//.test(href)) continue;
    const url = href.replace(/&.*$/, '');
    const title = (a.getAttribute('title') || a.textContent || '').replace(/\\s+/g, ' ').trim();
    const usable = title.length >= 4 && !/^[\\d:\\s]+(正在播放|Now playing)?[\\d:\\s]*$/i.test(title);
    const score = (a.id === 'video-title' ? 1000 : 0) + (usable ? title.length : -1);
    const current = best.get(url);
    if (!current || score > current.score) best.set(url, { score, title: usable ? title.slice(0, 100) : '', url });
  }
  return [...best.values()].filter((item) => item.title).slice(0, 12).map(({ title, url }) => ({ title, url }));
})()`;

const RECT_SCRIPT = `(() => { const v = document.querySelector('video'); if (!v) return null; const r = v.getBoundingClientRect(); return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height }; })()`;

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', { awaitPromise: true, expression, returnByValue: true });
  return result?.result?.value;
}

async function withPageClient(page, work) {
  const client = await createDevToolsClient(page.webSocketDebuggerUrl);
  try {
    return await work(client);
  } finally {
    client.close?.();
  }
}

async function controlBrowserVideo(action, request, browserLabel, page, pages) {
  const base = { action, browserLabel, page: formatBrowserPage(page), pageCount: pages.length };
  if (!page.webSocketDebuggerUrl) return { ...base, error: 'The selected tab does not expose a DevTools websocket.', ok: false };
  try {
    if (action === 'video_state') {
      const state = await withPageClient(page, (client) => evaluate(client, STATE_SCRIPT));
      return { ...base, ok: Boolean(state), video: state ?? { found: false } };
    }
    if (action === 'video_control') {
      const op = String(request?.op || '').trim();
      const script = op === 'rate' ? rateScript(request?.rate) : CONTROL_SCRIPTS[op];
      if (!script) return { ...base, error: `Unsupported video operation: ${op}`, ok: false };
      const value = await withPageClient(page, (client) => evaluate(client, script));
      return { ...base, ok: value !== false && value !== null && value !== undefined, op, value };
    }
    if (action === 'video_links') {
      const links = await withPageClient(page, (client) => evaluate(client, LINKS_SCRIPT));
      return { ...base, links: Array.isArray(links) ? links : [], ok: Array.isArray(links) && links.length > 0 };
    }
    if (action === 'video_frame') {
      const maxSide = Math.min(1280, Math.max(256, Number(request?.maxSide) || 960));
      const data = await withPageClient(page, async (client) => {
        const rect = await evaluate(client, RECT_SCRIPT);
        if (!rect || rect.width < 32 || rect.height < 32) return null;
        const scale = Math.min(1, maxSide / Math.max(rect.width, rect.height));
        const shot = await client.send('Page.captureScreenshot', { clip: { ...rect, scale }, format: 'jpeg', quality: 70 });
        return shot?.data ?? null;
      });
      return data ? { ...base, imageDataUrl: `data:image/jpeg;base64,${data}`, ok: true } : { ...base, error: 'No video on the page.', ok: false };
    }
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : String(error), ok: false };
  }
  return { ...base, error: `Unsupported action: ${action}`, ok: false };
}

module.exports = { controlBrowserVideo, CONTROL_SCRIPTS };
