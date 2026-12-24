import { desktopPetShellRuntime } from '../desktopShellRuntime';
import { desktopShellRuntimeCaptureSources } from '../life-companion/screen-watch/screenWatchCaptureSources';
import { grabCaptureSourceFrame } from '../services/captureSourceFrameGrab';
import { pushFrontendRuntimeError, pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { PetConfig } from '../types';
import { computerControl } from './computerControlTypes';
import { numberArg, stringArg } from './platformCapabilityArgs';
import type { PlatformCapability, PlatformCapabilityResult, PresentedImage } from './platformCapabilityTypes';

// One way to give the user a picture (user, 12-01: "统一所有关于图片发送的内容"): a screenshot,
// pictures found on the web, or an image file on this computer. Whatever the source, the pictures
// go into the chat; when the user is talking from WeChat or QQ the bridge sends chat pictures to
// the phone (qqBridgeRelay.ts). Drawing stays images.generate (it runs in the background), and
// stickers stay in her replies. The user asked for the picture, so no card.

const MAX_PICTURES = 4;
const SCREENSHOT_MAX_SIDE = 1920;
const KEPT_SCREENSHOT_MAX_SIDE = 8000;
/** Results tried at most when looking for good web pictures (downloads can fail or not match). */
const WEB_CANDIDATES = 12;

type Source = DesktopPetCaptureSourceLike;
export interface WebImageResult { page?: string; thumb?: string; title?: string; url: string }

export function pickScreens(sources: Source[], which: string): Source[] {
  const screens = sources.filter((source) => source.type === 'screen');
  if (which === 'primary') return screens.slice(0, 1);
  if (which === 'secondary') return screens.slice(1, 2);
  return screens;
}

/** The image search page: Bing Images with strict SafeSearch (no adult pictures). */
export function imageSearchUrl(query: string) {
  return `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&adlt=strict&safeSearch=strict&form=HDRSC2`;
}

const mimeOf = (dataUrl: string) => /^data:([^;,]+)/u.exec(dataUrl)?.[1] ?? 'image/png';
const extensionOf = (mimeType: string) => (mimeType.includes('jpeg') ? 'jpg' : mimeType.split('/')[1]?.replace(/[^a-z0-9]/gu, '') || 'png');

/** A window by its title or program, for “截一下浏览器”. */
export function pickWindow(sources: Source[], wanted: string) {
  const query = wanted.replace(/\s+/gu, '').toLowerCase();
  const name = (source: Source) => String(source.name ?? '').replace(/\s+/gu, '').toLowerCase();
  const windows = sources.filter((source) => source.type === 'window');
  return windows.find((source) => name(source) === query) ?? windows.find((source) => name(source).includes(query)) ?? null;
}

async function screenshot(which: string, options: { maxSide?: number; window?: string } = {}): Promise<PresentedImage[] | string> {
  const sources = await desktopShellRuntimeCaptureSources();
  const window = options.window ? pickWindow(sources, options.window) : null;
  if (options.window && !window) return `没找到叫“${options.window}”的窗口（最小化的窗口截不到）。`;
  const screens = window ? [window] : pickScreens(sources, which);
  if (!screens.length) return which === 'secondary' ? '没有找到副屏，现在只有一块屏幕。' : '没找到可以截图的屏幕。';
  const images: PresentedImage[] = [];
  for (const [index, source] of screens.entries()) {
    const frame = await grabCaptureSourceFrame(source.id, { maxSide: options.maxSide ?? SCREENSHOT_MAX_SIDE, nativeSize: source.bounds });
    if (!frame?.imageDataUrl) continue;
    const mimeType = mimeOf(frame.imageDataUrl);
    images.push({ dataUrl: frame.imageDataUrl, mimeType, name: `屏幕截图${screens.length > 1 ? `-${index + 1}` : ''}.${extensionOf(mimeType)}` });
  }
  return images.length ? images : '截图没成功（没拿到画面）。';
}

/** “截个图存到桌面 / 放到剪贴板”: the whole picture, not the smaller one the chat shows. */
async function keepScreenshot(where: string, which: string, window: string): Promise<PlatformCapabilityResult> {
  const pictures = await screenshot(which || (where === 'clipboard' ? 'primary' : 'all'), { maxSide: KEPT_SCREENSHOT_MAX_SIDE, window });
  if (typeof pictures === 'string') return { ok: false, text: pictures };
  if (where === 'clipboard') {
    const copied = await computerControl({ action: 'write_image', dataUrl: pictures[0].dataUrl, kind: 'clipboard' });
    return copied.ok ? { ok: true, text: '截图在剪贴板里了，用户按 Ctrl+V 就能粘贴。' } : { ok: false, text: `没放进剪贴板：${copied.error ?? '未知原因'}` };
  }
  const saved: string[] = [];
  for (const picture of pictures) {
    const result = await computerControl({ dataUrl: picture.dataUrl, folder: where, kind: 'pictureFile' });
    if (!result.ok || !result.path) return { ok: false, text: `截图没存成：${result.error ?? '未知原因'}${saved.length ? `（前面的存好了：${saved.join('、')}）` : ''}` };
    saved.push(result.path);
  }
  return { ok: true, text: `截图存好了：${saved.join('、')}。` };
}

async function localFile(path: string): Promise<PresentedImage[] | string> {
  if (!path) return '要给出图片文件的完整路径（不知道路径就先用找文件的工具找到它）。';
  const result = await desktopPetShellRuntime.readFileDataUrl({ maxBytes: 15 * 1024 * 1024, path }) as { dataUrl?: string; error?: string; ok?: boolean; reason?: string } | null;
  if (!result?.ok || !result.dataUrl) return result?.reason === 'sensitive-path' ? '这个位置的文件不能发（系统或隐私目录）。' : `读不到这个文件：${result?.error ?? '未知原因'}`;
  const mimeType = mimeOf(result.dataUrl);
  if (!mimeType.startsWith('image/')) return '这个文件不是图片。';
  const name = path.split(/[\\/]/u).pop() || `图片.${extensionOf(mimeType)}`;
  return [{ dataUrl: result.dataUrl, mimeType, name }];
}

/** Asks the vision model whether a picture is what was asked for; null when it cannot look (keep the picture). */
async function looksRight(settings: PetConfig['settings'], dataUrl: string, query: string): Promise<boolean | null> {
  try {
    const { summarizeAgentVisualSnapshot } = await import('../services/agentVisualSnapshotService');
    const answer = await summarizeAgentVisualSnapshot({
      imageDataUrl: dataUrl,
      promptMode: 'desktop',
      question: `用户想要的图片是：“${query}”。这张图符合吗？第一个字只回答“是”或“否”，然后用一句话说图里是什么。图里如果有色情、血腥内容，回答“否”。`,
      settings,
      sourceLabel: '网上找到的图片',
    });
    const text = String(answer ?? '').trim();
    if (/^[“"]?是/u.test(text)) return true;
    if (/^[“"]?否|^[“"]?不/u.test(text)) return false;
    return null;
  } catch {
    return null;
  }
}

export interface WebImageSearchDeps {
  open: (url: string) => Promise<{ ok?: boolean; error?: string } | null>;
  results: () => Promise<WebImageResult[]>;
  fetch: (url: string, referer?: string) => Promise<{ dataUrl?: string; mimeType?: string; ok?: boolean; sizeBytes?: number } | null>;
  check: (dataUrl: string) => Promise<boolean | null>;
  wait: (ms: number) => Promise<void>;
}

/** Searches, downloads and checks web pictures until `count` good ones are found. */
export async function findWebImages(query: string, count: number, deps: WebImageSearchDeps, signal?: AbortSignal): Promise<{ images: PresentedImage[]; sources: string[] } | string> {
  const opened = await deps.open(imageSearchUrl(query));
  if (opened && opened.ok === false) return `打不开图片搜索：${opened.error ?? '未知原因'}`;
  let results: WebImageResult[] = [];
  for (let attempt = 0; attempt < 3 && !results.length; attempt += 1) {
    if (attempt) await deps.wait(1500);
    results = await deps.results();
  }
  if (!results.length) return `没搜到“${query}”的图片。`;
  const images: PresentedImage[] = [];
  const sources: string[] = [];
  let rejected = 0;
  for (const result of results.slice(0, WEB_CANDIDATES)) {
    if (images.length >= count || signal?.aborted) break;
    const fetched = (await deps.fetch(result.url, result.page)) ?? null;
    // The original can be gone or blocked: the search's own thumbnail is a smaller fallback.
    const picture = fetched?.ok && fetched.dataUrl ? fetched : result.thumb ? await deps.fetch(result.thumb) : null;
    if (!picture?.ok || !picture.dataUrl) continue;
    if (await deps.check(picture.dataUrl) === false) { rejected += 1; continue; }
    const mimeType = picture.mimeType ?? mimeOf(picture.dataUrl);
    images.push({ dataUrl: picture.dataUrl, mimeType, name: `${query.slice(0, 20)}-${images.length + 1}.${extensionOf(mimeType)}`, sizeBytes: picture.sizeBytes });
    sources.push(result.page || result.url);
  }
  if (!images.length) return rejected ? `搜到了一些图，但看下来都不太对得上“${query}”。换个说法再找找？` : `“${query}”的图片都下载不下来。`;
  return { images, sources };
}

function browserDeps(settings: PetConfig['settings'], query: string): WebImageSearchDeps {
  const control = (request: Record<string, unknown>) => desktopPetShellRuntime.controlBrowser({ ...request, settings });
  return {
    check: (dataUrl) => looksRight(settings, dataUrl, query),
    fetch: (url, referer) => control({ action: 'fetch_image', referer, url }) as ReturnType<WebImageSearchDeps['fetch']>,
    open: (url) => control({ action: 'open_url', forceOpen: true, url }) as ReturnType<WebImageSearchDeps['open']>,
    results: async () => {
      const result = await control({ action: 'image_results' }) as { images?: WebImageResult[] } | null;
      return Array.isArray(result?.images) ? result.images : [];
    },
    wait: (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms); }),
  };
}

const sendImages: PlatformCapability = {
  args: [
    { description: 'Where the picture comes from: screen (a screenshot), web (search the internet for pictures of something), file (an image file on this computer).', enumValues: ['screen', 'web', 'file'], key: 'source', required: true, type: 'string' },
    { description: 'web: what to look for, in the words that find it best (e.g. "原神 钟离 官方立绘").', key: 'query', type: 'string' },
    { description: 'web: how many pictures (1-4, default 3).', key: 'count', type: 'number' },
    { description: 'screen: all (default), primary or secondary.', enumValues: ['all', 'primary', 'secondary'], key: 'screen', type: 'string' },
    { description: 'screen: only this window, by its title or program (instead of a whole screen).', key: 'window', type: 'string' },
    { description: 'screen: keep the screenshot instead of sending it: "clipboard", or a folder ("桌面", "图片", "下载", or a full path). Leave out to show it in the chat.', key: 'save_to', type: 'string' },
    { description: 'file: the full path of the image file.', key: 'path', type: 'string' },
  ],
  description: 'Give the user pictures, shown in the chat (and sent to their phone when they talk from WeChat or QQ): a screenshot of the computer ("截个图发我"; with save_to "截个图存到桌面", "截图放剪贴板"), pictures found on the web ("找几张原神钟离的图", "发张猫猫图"), or an image file on this computer ("把桌面那张照片发我"; find its path first). For drawing a new picture use images.generate; to read the screen yourself use look.',
  describe: (args) => {
    const source = stringArg(args, 'source');
    if (source === 'web') return `上网找图：${stringArg(args, 'query')}`;
    if (source === 'file') return `发图片文件：${stringArg(args, 'path').split(/[\\/]/u).pop() ?? ''}`;
    if (stringArg(args, 'save_to')) return `截图${stringArg(args, 'save_to') === 'clipboard' ? '放进剪贴板' : `存到${stringArg(args, 'save_to')}`}`;
    return stringArg(args, 'screen') === 'secondary' ? '截副屏的图' : stringArg(args, 'screen') === 'primary' ? '截主屏的图' : '截屏幕的图';
  },
  group: '图片',
  id: 'images.send',
  risk: 'read',
  title: '发图片',
  run: async (context, args): Promise<PlatformCapabilityResult> => {
    if (stringArg(args, 'source') === 'screen' && stringArg(args, 'save_to')) {
      return keepScreenshot(stringArg(args, 'save_to'), stringArg(args, 'screen'), stringArg(args, 'window'));
    }
    if (!context.presentImages) return { ok: false, text: '这里发不了图片，只能在聊天里发。' };
    const source = stringArg(args, 'source');
    try {
      let images: PresentedImage[] | string;
      let note = '';
      if (source === 'web') {
        const query = stringArg(args, 'query').trim();
        if (!query) return { ok: false, text: '要说清楚找什么图。' };
        const count = Math.max(1, Math.min(MAX_PICTURES, Math.round(numberArg(args, 'count') ?? 3)));
        const settings = context.configRef.current.settings;
        const search = async (signal?: AbortSignal) => {
          const found = await findWebImages(query, count, browserDeps(settings, query), signal);
          if (typeof found === 'string') return { ok: false, text: found };
          pushFrontendRuntimeLog('images', 'web pictures found', { count: found.images.length });
          return {
            images: found.images,
            ok: true,
            text: `找到了 ${found.images.length} 张“${query}”的图，已经发出来了（来源：${found.sources.slice(0, 3).join('、')}）。问问用户是不是他想要的那种，不是的话可以换个说法再找。`,
          };
        };
        // Searching, downloading and checking takes half a minute or more: in the background, so
        // she can tell the user how long and keep talking; the pictures come with her own words.
        if (context.runInBackground) return context.runInBackground({ expect: '半分钟到一分钟', kind: 'web-images', run: search, title: `找图：${query}` });
        const found = await search();
        if (!found.ok || !found.images) return { ok: false, text: found.text };
        images = found.images;
        note = found.text;
      } else if (source === 'file') {
        images = await localFile(stringArg(args, 'path').trim());
      } else if (source === 'screen') {
        images = await screenshot(stringArg(args, 'screen') || 'all', { window: stringArg(args, 'window') });
      } else {
        return { ok: false, text: 'source 只能是 screen、web 或 file。' };
      }
      if (typeof images === 'string') return { ok: false, text: images };
      context.presentImages(images.slice(0, MAX_PICTURES), '');
      return { ok: true, text: `发好了，${Math.min(images.length, MAX_PICTURES)} 张，已经在聊天里（用户在微信或 QQ 上聊的话会一起发到手机）。${note}简短告诉用户发好了；不要描述画面，除非用户问。` };
    } catch (error) {
      pushFrontendRuntimeError('images', 'sending pictures failed', error);
      return { ok: false, text: `发图失败：${error instanceof Error ? error.message : String(error)}` };
    }
  },
};

export const IMAGE_SEND_CAPABILITIES: PlatformCapability[] = [sendImages];
