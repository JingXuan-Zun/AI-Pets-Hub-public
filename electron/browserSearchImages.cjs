const { createDevToolsClient } = require('./browserSearchDevToolsClient.cjs');
const { formatBrowserPage } = require('./browserSearchPages.cjs');

// Finding pictures on the web for the user ("找几张原神钟离的图", 2026-12-01): she opens an image
// search in her own browser, this reads the results with a fixed snippet (no script from the
// model), and pictures are downloaded here with limits: public http(s) only (never this computer
// or the home network), images only (no SVG), at most 8 MB, 15 s.

const IMAGE_RESULTS_SCRIPT = `(() => {
  const out = [];
  const seen = new Set();
  const add = (item) => { if (item.url && /^https?:/i.test(item.url) && !seen.has(item.url)) { seen.add(item.url); out.push(item); } };
  for (const a of document.querySelectorAll('a.iusc')) {
    try {
      const m = JSON.parse(a.getAttribute('m') || '{}');
      add({ page: m.purl || '', thumb: m.turl || '', title: m.t || m.desc || '', url: m.murl || '' });
    } catch (error) { /* a result without data */ }
    if (out.length >= 30) break;
  }
  if (!out.length) {
    for (const img of document.images) {
      const src = img.currentSrc || img.src;
      if (img.naturalWidth >= 200 && img.naturalHeight >= 150) add({ page: location.href, thumb: src, title: img.alt || '', url: src });
      if (out.length >= 30) break;
    }
  }
  return out;
})()`;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

/** Public web addresses only: not this computer, not the home network, not other schemes. */
function isPublicHttpUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.internal')) return false;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return false;
  return true;
}

async function readImageResults(action, browserLabel, page, pages) {
  const base = { action, browserLabel, page: formatBrowserPage(page), pageCount: pages.length };
  if (!page.webSocketDebuggerUrl) return { ...base, error: 'The selected tab does not expose a DevTools websocket.', ok: false };
  const client = await createDevToolsClient(page.webSocketDebuggerUrl);
  try {
    const result = await client.send('Runtime.evaluate', { awaitPromise: true, expression: IMAGE_RESULTS_SCRIPT, returnByValue: true });
    const images = Array.isArray(result?.result?.value) ? result.result.value : [];
    return { ...base, images, ok: images.length > 0 };
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : String(error), ok: false };
  } finally {
    client.close?.();
  }
}

async function fetchImage(request) {
  const url = String(request?.url || '');
  if (!isPublicHttpUrl(url)) return { action: 'fetch_image', error: 'Only public web pictures can be fetched.', ok: false };
  try {
    // Loaded here, not at the top: the module is also loaded by plain-Node tests.
    const { net } = require('electron');
    const response = await net.fetch(url, {
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8', ...(request?.referer && isPublicHttpUrl(request.referer) ? { Referer: String(request.referer) } : {}) },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return { action: 'fetch_image', error: `HTTP ${response.status}`, ok: false };
    const mimeType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!mimeType.startsWith('image/') || mimeType.includes('svg')) return { action: 'fetch_image', error: `Not a picture (${mimeType || 'unknown'}).`, ok: false };
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_IMAGE_BYTES) return { action: 'fetch_image', error: 'Picture too large.', ok: false };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES) return { action: 'fetch_image', error: 'Picture too large.', ok: false };
    if (buffer.length < 2048) return { action: 'fetch_image', error: 'Picture too small.', ok: false };
    return { action: 'fetch_image', dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`, mimeType, ok: true, sizeBytes: buffer.length };
  } catch (error) {
    return { action: 'fetch_image', error: error instanceof Error ? error.message : String(error), ok: false };
  }
}

module.exports = { fetchImage, IMAGE_RESULTS_SCRIPT, isPublicHttpUrl, readImageResults };
