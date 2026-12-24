const fs = require('fs');
const path = require('path');
const { failure } = require('./jsonScript.cjs');

// Keeps a screenshot as a file ("截个图存到桌面"). Never writes over a file, only pictures, only into
// a folder that is there already.

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const FOLDERS = { 桌面: 'desktop', 下载: 'downloads', 文档: 'documents', 图片: 'pictures' };

const stamp = (date) => {
  const two = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
};

/** "桌面", a full path, or nothing (Pictures). */
function resolvePictureFolder(folder, app) {
  const wanted = String(folder ?? '').trim();
  if (!wanted) return app.getPath('pictures');
  if (FOLDERS[wanted]) return app.getPath(FOLDERS[wanted]);
  if (!path.isAbsolute(wanted)) throw new Error('文件夹要写完整路径，或者写“桌面”“下载”“文档”“图片”。');
  return path.resolve(wanted);
}

function freePath(folder, base, extension) {
  for (let number = 1; ; number += 1) {
    const candidate = path.join(folder, `${base}${number > 1 ? ` (${number})` : ''}.${extension}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

function createPictureFileService({ app, isSensitivePath = () => false, now = () => new Date() }) {
  return async function control({ dataUrl, folder, name } = {}) {
    try {
      const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/u.exec(String(dataUrl ?? ''));
      if (!match) return { error: '没有图片内容。', ok: false };
      const target = resolvePictureFolder(folder, app);
      if (isSensitivePath(target)) return { error: '这个位置不能存。', ok: false };
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) return { error: `没有这个文件夹：${target}`, ok: false };
      const base = String(name || `屏幕截图 ${stamp(now())}`).replace(/[\\/:*?"<>|]/gu, '_').slice(0, 80);
      const file = freePath(target, base, EXTENSIONS[match[1]]);
      await fs.promises.writeFile(file, Buffer.from(match[2], 'base64'), { flag: 'wx' });
      return { ok: true, path: file };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createPictureFileService, freePath, resolvePictureFolder };
