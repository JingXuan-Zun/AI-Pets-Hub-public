const fs = require('fs');
const path = require('path');
const { decodeTextBytes, encodeText } = require('../textEncoding.cjs');
const { EDITABLE_DOCUMENTS, editOffice } = require('./officeEdit.cjs');
const { editText } = require('./textEdit.cjs');

const MAX_BYTES = 30 * 1024 * 1024;
const OTHER_DOCUMENTS = { '.doc': '老格式的 Word（.doc）', '.pdf': 'PDF', '.ppt': '老格式的 PPT（.ppt）', '.xls': '老格式的 Excel（.xls）' };

function editPlain(bytes, edits) {
  const now = decodeTextBytes(bytes);
  if (!now) throw new Error('这不是文本文件，里面的字改不了。下一步：告诉用户要用它自己的程序改。');
  let same = false;
  try { same = encodeText(now.text, now.encoding).equals(bytes); } catch { /* characters its encoding cannot hold */ }
  if (!same) throw new Error('这个文件的编码比较特殊，改了会变成乱码，所以没有动。下一步：告诉用户，用它自己的程序改。');
  const { changes, text } = editText(now.text, edits);
  return { bytes: encodeText(text, now.encoding), changes };
}

/** Puts the new bytes in place; when that breaks off halfway (a full disk), the old ones go back. */
async function replaceBytes(file, before, after) {
  try {
    await fs.promises.writeFile(file, after);
  } catch (error) {
    if (error.code === 'EBUSY' || error.code === 'EPERM') throw new Error('这个文件正开着，先关掉它。');
    await fs.promises.writeFile(file, before).catch(() => undefined);
    throw error;
  }
}

/** Changes a few words of one file. With `check` nothing is written: it only says what would change. */
async function editFile(file, { check, edits }) {
  if (!Array.isArray(edits) || !edits.length) throw new Error('没有写要改什么（edits）。');
  if (edits.length > 50) throw new Error('一次最多 50 处不同的改动。下一步：分几次改。');
  const extension = path.extname(file).toLowerCase();
  if (OTHER_DOCUMENTS[extension]) throw new Error(`${OTHER_DOCUMENTS[extension]}里的字改不了。下一步：告诉用户，用它自己的程序改，或另存成新格式。`);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('Path is not a file.');
  if (stat.size > MAX_BYTES) throw new Error('这个文件太大了（最多 30MB）。');
  const before = await fs.promises.readFile(file);
  const result = EDITABLE_DOCUMENTS.includes(extension) ? editOffice(before, extension, edits) : editPlain(before, edits);
  if (result.changes.every((item) => item.before === item.after)) throw new Error('改完和原来一模一样，没有动。下一步：看看 text 是不是写成和 find 一样了。');
  if (!check) await replaceBytes(file, before, result.bytes);
  return { changes: result.changes, formulas: Boolean(result.formulas), ok: true, path: file };
}

module.exports = { editFile };
