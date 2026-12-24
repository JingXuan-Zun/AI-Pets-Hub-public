// The words of a PDF (12-25), with unpdf (pdf.js made for Node). Page by page with a pause between,
// so a thick book does not hold up the app.
//
// unpdf 3.1.0 lies in electron/vendor and is not one of the npm dependencies: a new dependency
// ends the small online updates (every installed copy would need the whole package again, see
// shellFingerprint in scripts/build-app-update.mjs), and code that came with such an update would
// not find an npm module with import() at all (bootstrap.cjs only teaches that to require).

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const READER = pathToFileURL(path.join(__dirname, '..', 'vendor', 'unpdf', 'lib', 'index.mjs')).href;

const MAX_SECONDS = 60;

// Older Chinese PDFs only name their font and write in GBK or the font's own numbers; Adobe's tables
// turn those into characters (resources/pdf-cmaps, from pdfjs-dist 6.5.438, the version unpdf is made
// of; Adobe's license is beside them). What is missing is said instead of quietly leaving words out.
const TABLES = path.join(__dirname, '..', '..', 'resources', 'pdf-cmaps');

function tableReader(missing) {
  return class {
    async fetch({ filename, kind }) {
      if (kind !== 'cMapUrl' || !/^[\w-]+\.bcmap$/u.test(filename)) throw new Error('not available');
      try {
        return new Uint8Array(await fs.promises.readFile(path.join(TABLES, filename)));
      } catch {
        missing.add(filename);
        throw new Error('no table');
      }
    }
  };
}

function pageText(items) {
  let text = '';
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    text += item.str;
    if (item.hasEOL) text += '\n';
  }
  // A line that breaks inside a Chinese sentence is one sentence.
  return text.replace(/(?<=[\p{Script=Han}，、；：（“])\n(?=[\p{Script=Han}，、；：。！？）”])/gu, '').replace(/[ \t]+\n/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim();
}

async function readPdf(bytes) {
  const { getDocumentProxy } = await import(READER);
  const missing = new Set();
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes), { BinaryDataFactory: tableReader(missing), cMapPacked: true, cMapUrl: 'tables/', useWorkerFetch: false, verbosity: 0 });
  } catch (error) {
    throw new Error(/password/iu.test(`${error?.name} ${error?.message}`) ? '这个 PDF 有密码，要用户先解开。' : '这不是正常的 PDF，或者文件坏了。');
  }
  try {
    const deadline = Date.now() + MAX_SECONDS * 1000;
    const pages = [];
    for (let number = 1; number <= pdf.numPages && Date.now() < deadline; number += 1) {
      const page = await pdf.getPage(number);
      const text = pageText((await page.getTextContent()).items);
      page.cleanup();
      if (text) pages.push(`【第 ${number} 页】\n${text}`);
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    const look = '可以用 open_file 打开它，再用 look 一页一页看。';
    if (!pages.length && missing.size) throw new Error(`这个 PDF 用的是老式的中文字体写法，还缺一份字体对照表，读不出文字。${look}`);
    if (!pages.length) throw new Error(`这个 PDF 有 ${pdf.numPages} 页，里面全是图片（多半是扫描的），读不出文字。${look}`);
    return `${missing.size ? `（注意：有些字用的是老式中文字体写法，没能读出来，下面可能缺字。${look}）\n\n` : ''}${pages.join('\n\n')}${pdf.numPages && Date.now() >= deadline ? '\n\n（太长了，后面的页没有读完）' : ''}`;
  } finally {
    await (pdf.destroy?.() ?? pdf.loadingTask?.destroy?.());
  }
}

module.exports = { pageText, readPdf };
