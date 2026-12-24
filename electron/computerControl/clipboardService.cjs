const { failure } = require('./jsonScript.cjs');

// The clipboard as text, and a screenshot into it or into a file. Electron 44 made the clipboard
// calls asynchronous; `await` fits both.

const MAX_READ_CHARS = 8000;
const MAX_WRITE_CHARS = 200_000;

function createClipboardService({ clipboard, ClipboardItem, nativeImage, writeImage }) {
  return async function control({ action, dataUrl, text } = {}) {
    try {
      if (action === 'read') {
        const value = String(await clipboard.readText() ?? '');
        if (value) return { length: value.length, ok: true, text: value.slice(0, MAX_READ_CHARS) };
        const image = typeof clipboard.has === 'function' ? await Promise.resolve(clipboard.has('image/png')).catch(() => false) : false;
        return { empty: !image, image: Boolean(image), ok: true };
      }
      if (action === 'write') {
        if (typeof text !== 'string' || !text) return { error: '没有要复制的内容。', ok: false };
        await clipboard.writeText(text.slice(0, MAX_WRITE_CHARS));
        // Read back: another program can hold the clipboard for a moment.
        const written = String(await clipboard.readText() ?? '');
        return written.replace(/\r\n/gu, '\n') === text.slice(0, MAX_WRITE_CHARS).replace(/\r\n/gu, '\n') ? { length: text.length, ok: true } : { error: '剪贴板被别的软件占着，没有写进去。', ok: false };
      }
      if (action === 'clear') {
        clipboard.clear();
        return { ok: true };
      }
      if (action === 'write_image') {
        const image = nativeImage.createFromDataURL(String(dataUrl ?? ''));
        if (image.isEmpty()) return { error: '这张图复制不了。', ok: false };
        await writeImage({ clipboard, ClipboardItem }, image);
        return { ok: true };
      }
      return { error: `不支持的动作：${action}`, ok: false };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createClipboardService };
