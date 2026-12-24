const fs = require('fs');
const path = require('path');
const { failure } = require('./jsonScript.cjs');
const { finishMp4 } = require('./mp4Finish.cjs');
const { freePath } = require('./pictureFileService.cjs');

// The file a screen recording is written into, piece by piece while it runs (12-25), so a long one
// does not sit in memory and what was recorded stays if something stops it.

const MAX_PIECE = 64 * 1024 * 1024;
const LEAVE_FREE = 1024 ** 3;

function createRecordingFileService({ app, now = () => new Date() }) {
  let active = null;

  const actions = {
    async append({ id, piece }) {
      if (!active || active.id !== id) return { error: '没有在录。', ok: false };
      const bytes = Buffer.from(piece ?? []);
      if (!bytes.length || bytes.length > MAX_PIECE) return { error: '这一段录像不对。', ok: false };
      // A full disk harms everything else: stop while there is room left.
      const { bavail, bsize } = await fs.promises.statfs(path.dirname(active.path));
      if (bavail * bsize < LEAVE_FREE) return { error: '硬盘快满了。', ok: false };
      await active.file.write(bytes);
      active.bytes += bytes.length;
      return { ok: true };
    },
    async finish({ id }) {
      if (!active || active.id !== id) return { error: '没有在录。', ok: false };
      const done = active;
      active = null;
      await done.file.close();
      if (!done.bytes) { fs.rmSync(done.partial, { force: true }); return { error: '什么都没录到。', ok: false }; }
      if (done.path.endsWith('.mp4')) await finishMp4(done.partial);
      fs.renameSync(done.partial, done.path);
      return { ok: true, path: done.path, sizeBytes: done.bytes };
    },
    async start({ extension }) {
      if (active) return { error: '已经在录了。', ok: false };
      const date = now();
      const two = (value) => String(value).padStart(2, '0');
      const target = freePath(app.getPath('videos'), `录屏 ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`, extension === 'mp4' ? 'mp4' : 'webm');
      const partial = `${target}.part`;
      active = { bytes: 0, file: await fs.promises.open(partial, 'wx'), id: `${Date.now()}`, partial, path: target };
      return { id: active.id, ok: true, path: target };
    },
  };

  return async function control({ action, ...request } = {}) {
    if (!Object.hasOwn(actions, action)) return { error: `不支持的动作：${action}`, ok: false };
    try {
      return await actions[action](request);
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createRecordingFileService };
