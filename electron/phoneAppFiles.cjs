// Pictures and files the phone app sends (2026-12-24). The phone cuts a file into pieces and posts
// each one signed like any other request (phoneAppServer.cjs), so a big file never has to fit in
// one request or in memory. A finished upload waits here until the message that carries it comes.
//
// - kind "image": something for her to look at; read once for the chat, then deleted.
// - kind "file": kept, in 下载\AI Pets Hub, under its own name (never over an existing file).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_FILES_PER_MESSAGE = 9;
const MAX_OPEN_UPLOADS = 20;
const UPLOAD_TTL_MS = 60 * 60 * 1000;
const RESERVED_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/iu;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']);

/** A name Windows accepts and that cannot leave the folder it is put in. */
function safeFileName(name) {
  const cleaned = String(name ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u202a-\u202e\u2066-\u2069]/gu, '_').replace(/^[\s.]+|[\s.]+$/gu, '');
  const ext = path.extname(cleaned).slice(0, 20);
  const base = cleaned.slice(0, cleaned.length - path.extname(cleaned).length).slice(0, 120).trim() || '文件';
  return `${RESERVED_NAMES.test(base) ? `_${base}` : base}${ext}`;
}

function createPhoneAppFiles({ tempDir, saveDir, now = () => Date.now(), log = () => undefined }) {
  /** deviceId + uploadId -> { at, kind, mimeType, name, next, received, size, tempPath } */
  const uploads = new Map();
  const keyOf = (deviceId, uploadId) => `${deviceId}\n${uploadId}`;

  function drop(key) {
    const upload = uploads.get(key);
    uploads.delete(key);
    if (upload) fs.rmSync(upload.tempPath, { force: true });
  }

  function dropOld() {
    for (const [key, upload] of uploads) if (now() - upload.at > UPLOAD_TTL_MS) drop(key);
    while (uploads.size > MAX_OPEN_UPLOADS) drop(uploads.keys().next().value);
  }

  // Pieces left by a run that ended in the middle of an upload.
  try { fs.rmSync(tempDir, { force: true, recursive: true }); } catch { /* in use: next start */ }

  /**
   * One piece. Always answers with the index it wants next, so a piece that arrives twice (the
   * phone tried another address) or a PC that restarted in between sorts itself out.
   */
  function addPiece(deviceId, payload) {
    const uploadId = String(payload?.uploadId ?? '');
    const index = Number(payload?.index);
    const size = Number(payload?.size);
    if (!/^[\w-]{6,64}$/u.test(uploadId) || !Number.isInteger(index) || index < 0) return { error: 'bad-upload', ok: false };
    if (!Number.isInteger(size) || size <= 0) return { error: 'empty', ok: false };
    const kind = payload.kind === 'image' ? 'image' : 'file';
    if (size > (kind === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES)) return { error: 'too-large', ok: false };
    if (kind === 'image' && !IMAGE_TYPES.has(payload.mimeType)) return { error: 'bad-type', ok: false };
    dropOld();
    const key = keyOf(deviceId, uploadId);
    let upload = uploads.get(key);
    if (!upload) {
      if (index !== 0) return { next: 0, ok: true };
      fs.mkdirSync(tempDir, { recursive: true });
      upload = {
        at: now(), kind, mimeType: String(payload.mimeType ?? '').slice(0, 100), name: safeFileName(payload.name),
        next: 0, received: 0, size, tempPath: path.join(tempDir, `${crypto.randomUUID()}.part`),
      };
      fs.writeFileSync(upload.tempPath, '');
      uploads.set(key, upload);
    }
    if (index !== upload.next) return { done: upload.received === upload.size, next: upload.next, ok: true };
    const bytes = Buffer.from(String(payload.data ?? ''), 'base64');
    if (!bytes.length || upload.received + bytes.length > upload.size) {
      drop(key);
      return { error: 'bad-piece', ok: false };
    }
    // Written in one go: the same piece on its way twice cannot get in between.
    fs.appendFileSync(upload.tempPath, bytes);
    upload.received += bytes.length;
    upload.next += 1;
    upload.at = now();
    return { done: upload.received === upload.size, next: upload.next, ok: true };
  }

  function keepFile(upload) {
    fs.mkdirSync(saveDir, { recursive: true });
    const ext = path.extname(upload.name);
    const base = upload.name.slice(0, upload.name.length - ext.length);
    for (let i = 1; i < 1000; i += 1) {
      const target = path.join(saveDir, i === 1 ? upload.name : `${base} (${i})${ext}`);
      try {
        fs.copyFileSync(upload.tempPath, target, fs.constants.COPYFILE_EXCL);
        return target;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
      }
    }
    throw new Error('no free file name');
  }

  /** Every one of a message's uploads is here and complete. */
  function hasAll(deviceId, uploadIds) {
    return uploadIds.every((id) => {
      const upload = uploads.get(keyOf(deviceId, id));
      return Boolean(upload) && upload.received === upload.size;
    });
  }

  /** The message's pictures (data URLs) and files (kept, with their path). */
  function take(deviceId, uploadIds) {
    const images = [];
    const files = [];
    for (const id of uploadIds) {
      const key = keyOf(deviceId, id);
      const upload = uploads.get(key);
      if (upload.kind === 'image') images.push(`data:${upload.mimeType};base64,${fs.readFileSync(upload.tempPath).toString('base64')}`);
      else files.push({ name: upload.name, path: keepFile(upload), size: upload.size });
      drop(key);
    }
    log('files received', { files: files.length, images: images.length });
    return { files, images };
  }

  return { addPiece, hasAll, take };
}

/** The upload ids a message names (unknown shapes are left out). */
function uploadIdsOf(value) {
  return Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string' && id))].slice(0, MAX_FILES_PER_MESSAGE) : [];
}

module.exports = { createPhoneAppFiles, safeFileName, uploadIdsOf };
