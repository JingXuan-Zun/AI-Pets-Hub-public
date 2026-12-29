const { strFromU8, strToU8, unzipSync, zipSync } = require('fflate');
const { readBook, rowXml } = require('./excelText.cjs');
const { MAX_UNPACKED } = require('./officeDocuments.cjs');
const { replaceWords, slidePieces, wordPieces } = require('./officeText.cjs');
const { change, locate } = require('./textEdit.cjs');

// A few words inside a Word, Excel or PowerPoint file (12-28). Before, changing a phone number in a
// document meant writing the whole document again, and its layout was gone.

function open(bytes) {
  let total = 0;
  const parts = unzipSync(bytes, { filter: (file) => { total += file.originalSize; if (total > MAX_UNPACKED) throw new Error('这个文件解开后太大了。'); return true; } });
  return { parts, read: (name) => (parts[name] ? strFromU8(parts[name]) : ''), save: (name, xml) => { parts[name] = strToU8(xml); } };
}

const wordsOf = (pieces) => pieces.map((piece) => piece.text).join('');

/** Word and PowerPoint: each part (the document, or one slide) is text of its own. */
function editParts(file, names, kind, edits) {
  const read = kind === 'word' ? wordPieces : slidePieces;
  const changes = [];
  for (const edit of edits) {
    const next = String(edit.text ?? '').replace(/\r\n/gu, '\n');
    const all = names.map((name) => wordsOf(read(file.read(name)))).join('');
    const places = locate(all, edit);
    changes.push(...places.map((place) => change(all, place, next)));
    let start = all.length;
    for (const name of [...names].reverse()) {
      let xml = file.read(name);
      const length = wordsOf(read(xml)).length;
      start -= length;
      const here = places.filter(([from]) => from >= start && from < start + length);
      if (here.some(([, to]) => to > start + length)) throw new Error('这处改动跨了两页。下一步：一页一页改。');
      for (const [from, to] of [...here].reverse()) xml = replaceWords(xml, kind, from - start, to - start, next);
      if (here.length) file.save(name, xml);
    }
  }
  return changes;
}

const HEADER_NAMES = (file) => new Set(Object.keys(file.parts).filter((name) => /^xl\/tables\/[^/]+\.xml$/u.test(name)).flatMap((name) => [...file.read(name).matchAll(/<tableColumn\b[^>]*\bname="([^"]*)"/gu)].map((match) => match[1])));

/** Excel keeps the last results of its formulas; this has it work them out again when it opens the file. */
function recalculateOnOpen(file) {
  const book = file.read('xl/workbook.xml');
  if (/<calcPr\b/u.test(book)) file.save('xl/workbook.xml', book.replace(/<calcPr\b(?![^>]*fullCalcOnLoad)/u, '<calcPr fullCalcOnLoad="1"'));
  else file.save('xl/workbook.xml', book.replace(/(<\/definedNames>|<\/sheets>(?![\s\S]*<\/definedNames>))/u, '$1<calcPr fullCalcOnLoad="1"/>'));
}

const PART_OF_BOOK = /^xl\/(?:workbook\.xml|styles\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/u;

function editBook(file, edits) {
  const headers = HEADER_NAMES(file);
  const changes = [];
  let formulas = false;
  for (const edit of edits) {
    const next = String(edit.text ?? '');
    if (/\n/u.test(`${edit.find ?? ''}${next}`)) throw new Error('表格一次改一行，不能跨行。下一步：每一行写成单独的一处改动。');
    const sheets = readBook(Object.fromEntries(Object.keys(file.parts).filter((name) => PART_OF_BOOK.test(name)).map((name) => [name, file.read(name)])));
    const rows = sheets.flatMap((sheet) => sheet.rows.map((row) => ({ ...row, sheet })));
    const all = rows.map((row) => row.text).join('\n');
    const places = locate(all, edit);
    let start = all.length + 1;
    for (const row of [...rows].reverse()) {
      start -= row.text.length + 1;
      const here = places.filter(([from]) => from >= start && from <= start + row.text.length);
      if (!here.length) continue;
      const text = [...here].reverse().reduce((now, [from, to]) => now.slice(0, from - start) + next + now.slice(to - start), row.text);
      if (row.cells.some((cell, column) => cell && headers.has(cell.text) && cell.text !== text.split('\t')[column])) throw new Error('这一格是表格功能的列标题，直接改会让 Excel 报错。下一步：请用户在 Excel 里改这个标题。');
      const xml = file.read(row.sheet.file);
      file.save(row.sheet.file, xml.slice(0, row.at) + rowXml(row, text) + xml.slice(row.end));
      changes.unshift(...here.map(([from, to]) => ({ after: next, before: all.slice(from, to), line: row.number, sheet: sheets.length > 1 ? row.sheet.name : undefined })));
    }
    formulas ||= sheets.some((sheet) => sheet.rows.some((row) => /<f\b/u.test(row.body)));
  }
  if (formulas) recalculateOnOpen(file);
  return { changes, formulas };
}

const slideNumber = (name) => Number(/(\d+)\.xml$/u.exec(name)[1]);
const EDITORS = {
  '.docx': (file, edits) => { if (!file.parts['word/document.xml']) throw new Error('这不是正常的 Word 文档。'); return { changes: editParts(file, ['word/document.xml'], 'word', edits) }; },
  '.pptx': (file, edits) => ({ changes: editParts(file, Object.keys(file.parts).filter((name) => /^ppt\/slides\/slide\d+\.xml$/u.test(name)).sort((a, b) => slideNumber(a) - slideNumber(b)), 'slide', edits) }),
  '.xlsm': editBook,
  '.xlsx': editBook,
};

/** The file's new bytes and what changed; the bytes given stay as they are. */
function editOffice(bytes, extension, edits) {
  const file = open(bytes);
  const { changes, formulas = false } = EDITORS[extension](file, edits);
  return { bytes: Buffer.from(zipSync(file.parts)), changes, formulas };
}

module.exports = { EDITABLE_DOCUMENTS: Object.keys(EDITORS), editOffice };
