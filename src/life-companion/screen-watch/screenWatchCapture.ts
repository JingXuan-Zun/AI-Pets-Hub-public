import { desktopShellRuntimeCaptureSources } from './screenWatchCaptureSources';
import { grabCaptureSourceFrame } from '../../services/captureSourceFrameGrab';

export interface ScreenWatchFrame {
  imageDataUrl: string;
  sourceLabel: string;
}

interface Rect { height: number; width: number; x: number; y: number }

/** What the shell reports about the window in front. */
export interface ScreenWatchActiveWindow {
  displayId?: string | null;
  hwnd?: number | null;
  /** In physical pixels, like the bounds of the screens to capture. */
  nativeBounds?: Rect | null;
  title?: string | null;
}

type Source = DesktopPetCaptureSourceLike;
// A "window" much larger than its screen is a helper/overlay (e.g. one spanning every monitor);
// capturing it shows the whole desktop, which is more than the user agreed to.
const OVERSIZED_WINDOW_RATIO = 1.05;
const EDGE_TOLERANCE_PX = 2;

function screenOf(sources: Source[], displayId: string | null | undefined) {
  const screens = sources.filter((source) => source.type === 'screen');
  return screens.find((source) => displayId && source.displayId === displayId) ?? (screens.length === 1 ? screens[0] : undefined);
}

/** Larger than its screen, or than every screen when it is not known which one it is on. */
function spansScreens(window: Rect | null | undefined, sources: Source[], screen: Source | undefined) {
  const screens = (screen ? [screen] : sources.filter((source) => source.type === 'screen')).map((source) => source.bounds).filter((bounds) => bounds != null);
  return Boolean(window) && screens.length > 0 && screens.every((bounds) => isOversized(window as Rect, bounds as Rect));
}

function isOversized(window: Rect, screen: Rect) {
  return window.width > screen.width * OVERSIZED_WINDOW_RATIO || window.height > screen.height * OVERSIZED_WINDOW_RATIO;
}

/** The window fills this very screen (a full-screen game or video): the screen shows only that window. */
function fillsScreen(window: Rect | null | undefined, screen: Rect | null | undefined) {
  if (!window || !screen || isOversized(window, screen)) return false;
  return window.x <= screen.x + EDGE_TOLERANCE_PX && window.y <= screen.y + EDGE_TOLERANCE_PX
    && window.x + window.width >= screen.x + screen.width - EDGE_TOLERANCE_PX
    && window.y + window.height >= screen.y + screen.height - EDGE_TOLERANCE_PX;
}

function findWindow(sources: Source[], active: ScreenWatchActiveWindow) {
  const windows = sources.filter((source) => source.type === 'window');
  // A handle is exact: another window with the same title is not the one in front.
  if (active.hwnd) return windows.find((source) => source.id.split(':')[1] === String(active.hwnd));
  const title = (active.title ?? '').trim();
  const sameTitle = title ? windows.filter((source) => source.name.trim() === title) : [];
  return sameTitle.length === 1 ? sameTitle[0] : undefined;
}

/**
 * The window in front, and nothing more: that is what the user agreed to (outside review 12-24;
 * an unknown window used to fall back to the whole screen, other windows included). Null = not
 * this time. The screen itself only when the window in front fills it.
 */
export function pickScreenWatchSource(sources: Source[], active: ScreenWatchActiveWindow): Source | null {
  const screen = screenOf(sources, active.displayId);
  const window = findWindow(sources, active);
  // Sources often come without a size: the shell's own reading of the window in front counts too.
  if (window && !spansScreens(window.bounds, sources, screen) && !spansScreens(active.nativeBounds, sources, screen)) return window;
  return screen && fillsScreen(active.nativeBounds, screen.bounds) ? screen : null;
}

/** Captures what the user is looking at, at a resolution where text is readable. */
export async function captureScreenWatchFrame(active: ScreenWatchActiveWindow): Promise<ScreenWatchFrame | null> {
  const source = pickScreenWatchSource(await desktopShellRuntimeCaptureSources(), active);
  if (!source) return null;
  const frame = await grabCaptureSourceFrame(source.id, { nativeSize: source.bounds });
  return { imageDataUrl: frame.imageDataUrl, sourceLabel: source.name || (source.type === 'screen' ? '整个屏幕' : '当前窗口') };
}
