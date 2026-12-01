import { changedCells, THUMB_SIZE } from '../../live-watch/liveWatchRules';

// Wake-on-change for screen watching (2026-11-25, learned from Tongxi's watchers: run a cheap
// check, call the model only when something changed). Taking the screenshot costs nothing; the
// vision call is what costs. On the same window, a look whose picture barely differs from the last
// one looked at (the user away, reading a still page, a blinking cursor) is skipped.

export const SCREEN_WATCH_CHANGE = {
  /** Share of thumbnail cells that must differ from the last look's picture. */
  minShare: 0.02,
} as const;

/** Share (0–1) of thumbnail cells that differ between two grey thumbnails. */
export function frameChangeShare(current: ArrayLike<number>, previous: ArrayLike<number>) {
  const cells = changedCells(current, previous);
  let changed = 0;
  for (let index = 0; index < cells.length; index += 1) changed += cells[index];
  return cells.length ? changed / cells.length : 1;
}

export function isFrameUnchanged(current: ArrayLike<number> | null, previous: ArrayLike<number> | null) {
  if (!current || !previous || current.length !== previous.length) return false;
  return frameChangeShare(current, previous) < SCREEN_WATCH_CHANGE.minShare;
}

/** A grey THUMB_SIZE × THUMB_SIZE thumbnail of a captured frame (browser only). */
export async function greyThumbFromDataUrl(dataUrl: string): Promise<Uint8Array | null> {
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(THUMB_SIZE, THUMB_SIZE);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, THUMB_SIZE, THUMB_SIZE);
    bitmap.close();
    const pixels = context.getImageData(0, 0, THUMB_SIZE, THUMB_SIZE).data;
    const grey = new Uint8Array(THUMB_SIZE * THUMB_SIZE);
    for (let index = 0; index < grey.length; index += 1) grey[index] = (pixels[index * 4] * 0.299) + (pixels[index * 4 + 1] * 0.587) + (pixels[index * 4 + 2] * 0.114);
    return grey;
  } catch {
    return null;
  }
}
