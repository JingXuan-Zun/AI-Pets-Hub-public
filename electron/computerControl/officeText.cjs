// The words of a Word or PowerPoint part, each with its place in the XML: reading joins them,
// changing a few words puts new ones in the same places, so fonts and layout stay (12-28).

const decode = (text) => text.replace(/&(?:lt|gt|quot|apos|amp|#(\d+)|#x([\da-f]+));/giu, (entity, decimal, hex) => (decimal || hex ? String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)) : { '&amp;': '&', '&apos;': "'", '&gt;': '>', '&lt;': '<', '&quot;': '"' }[entity.toLowerCase()]));
const encode = (text) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '').replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');

const WORD = {
  marks: /<w:(del|instrText|moveFrom)\b(?:[^>]*[^>/])?>[\s\S]*?<\/w:\1>|<mc:Fallback\b[\s\S]*?<\/mc:Fallback>|(<w:tbl>)|(<\/w:tbl>)|<w:t(?:\s(?:[^>]*[^>/])?)?>([\s\S]*?)<\/w:t>|(<w:tab\/>)|(<w:(?:br|cr)\b[^>]*\/>)|(<\/w:p>)|(<\/w:tc>)|(<\/w:tr>)|<m:t(?:\s(?:[^>]*[^>/])?)?>([\s\S]*?)<\/m:t>/gu,
  write: (text) => `<w:t xml:space="preserve">${encode(text).replace(/\r?\n/gu, '</w:t><w:br/><w:t xml:space="preserve">').replace(/\t/gu, '</w:t><w:tab/><w:t xml:space="preserve">')}</w:t>`,
};

/** `at`/`end`: where the element is in the XML, for words that can be changed; none for a line end. */
function wordPieces(xml) {
  const pieces = [];
  let table = 0;
  for (const match of xml.matchAll(WORD.marks)) {
    const [whole, , open, close, words, tab, lineBreak, paragraph, cell, row, formula] = match;
    const after = match.index + whole.length;
    if (open) table += 1;
    else if (close) table -= 1;
    else if (words !== undefined) pieces.push({ at: match.index, end: after, text: decode(words) });
    else if (formula !== undefined) pieces.push({ text: decode(formula) });
    else if (tab) pieces.push({ text: '\t' });
    else if (lineBreak) pieces.push({ text: '\n' });
    else if (paragraph && table > 0) { if (!/^\s*<\/w:tc>/u.test(xml.slice(after, after + 40))) pieces.push({ text: ' ' }); } else if (paragraph) pieces.push({ text: '\n' });
    else if (cell && /^\s*<w:tc[ >]/u.test(xml.slice(after, after + 40))) pieces.push({ text: '\t' });
    else if (row) pieces.push({ text: '\n' });
  }
  return pieces;
}

function slidePieces(xml) {
  const pieces = [];
  for (const match of xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>|(<\/a:p>)/gu)) pieces.push(match[2] ? { text: '\n' } : { at: match.index, end: match.index + match[0].length, text: decode(match[1]) });
  return pieces;
}

const KINDS = {
  slide: { pieces: slidePieces, write: (text) => { if (/\n/u.test(text)) throw new Error('PPT 里一次只能改一段，不能加换行。下一步：分段改。'); return `<a:t>${encode(text)}</a:t>`; } },
  word: { pieces: wordPieces, write: WORD.write },
};

const isLow = (text, at) => /[\uDC00-\uDFFF]/u.test(text[at] ?? '') && /[\uD800-\uDBFF]/u.test(text[at - 1] ?? '');

/** Only what really differs, so words around it keep the look they have. */
function shrink(before, after) {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
  if (isLow(before, head) || isLow(after, head)) head -= 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  if (isLow(before, before.length - tail) || isLow(after, after.length - tail)) tail -= 1;
  return { from: head, insert: after.slice(head, after.length - tail), to: before.length - tail };
}

/** New XML with the characters `from` to `to` of its text replaced. */
function replaceWords(xml, kind, from, to, next) {
  const { pieces: read, write } = KINDS[kind];
  let at = 0;
  const pieces = read(xml).map((piece) => { const start = at; at += piece.text.length; return { ...piece, start, stop: at }; });
  const part = shrink(pieces.map((piece) => piece.text).join('').slice(from, to), next);
  const first = from + part.from;
  const last = from + part.to;
  const touched = pieces.filter((piece) => piece.start < last && piece.stop > first && piece.text);
  if (touched.some((piece) => piece.at === undefined)) throw new Error('这处改动跨了段落或格子，会弄乱排版。下一步：一段一段改，find 只写一段里的字。');
  if (!touched.length) {
    const beside = pieces.find((piece) => piece.at !== undefined && piece.stop === first && piece.text) ?? pieces.find((piece) => piece.at !== undefined && piece.start === first);
    if (!beside) throw new Error('这里没有文字可以接着写。下一步：把旁边有字的那一段写进 find。');
    touched.push(beside);
  }
  let out = xml;
  [...touched].reverse().forEach((piece, index, all) => {
    const head = piece.text.slice(0, Math.max(0, first - piece.start));
    const tail = piece.text.slice(Math.min(piece.text.length, Math.max(0, last - piece.start)));
    const words = `${head}${index === all.length - 1 ? part.insert : ''}${tail}`;
    out = out.slice(0, piece.at) + write(words) + out.slice(piece.end);
  });
  return out;
}

module.exports = { decode, encode, replaceWords, slidePieces, wordPieces };
