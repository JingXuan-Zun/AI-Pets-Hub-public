const { decode, encode } = require('./officeText.cjs');

// The cells of an Excel file with their places in the XML: read as rows of text, and changed one row
// at a time without touching the look of a cell, its neighbours or the formulas (12-28).

/** Which cell styles are dates: Excel stores a date as a plain number. */
function dateStyles(styles = '') {
  const custom = new Set([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/gu)].filter(([, , code]) => /[ymdh年月日时]/iu.test(decode(code).replace(/"[^"]*"|\[[^\]]*\]/gu, ''))).map(([, id]) => Number(id)));
  const builtin = (id) => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
  const formats = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u.exec(styles)?.[1] ?? '';
  return [...formats.matchAll(/<xf\b[^>]*?numFmtId="(\d+)"/gu)].map(([, id]) => builtin(Number(id)) || custom.has(Number(id)));
}

function dateText(value) {
  const time = new Date(Math.round((value - 25569) * 86_400_000));
  const day = time.toISOString();
  return value < 1 ? day.slice(11, 16) : value % 1 ? day.slice(0, 16).replace('T', ' ') : day.slice(0, 10);
}

/** The other way round; null when the words are no date. */
function dateNumber(text) {
  const [, year, month, day, hour = '0', minute = '0'] = /^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?(?:\s+(\d{1,2}):(\d{2}))?$/u.exec(text) ?? [];
  if (year) return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)) / 86_400_000 + 25569;
  const clock = /^(\d{1,2}):(\d{2})$/u.exec(text);
  return clock ? (Number(clock[1]) * 60 + Number(clock[2])) / 1440 : null;
}

const columnOf = (reference) => [...(/^[A-Z]+/u.exec(reference)?.[0] ?? 'A')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const letters = (index) => (index >= 26 ? letters(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));
const texts = (xml) => decode([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/gu, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gu)].map((match) => match[1]).join(''));

function readCell({ attributes, inner }, { dates, shared }) {
  const type = /\bt="(\w+)"/u.exec(attributes)?.[1];
  const raw = /<v>([\s\S]*?)<\/v>/u.exec(inner)?.[1];
  const isDate = Boolean(dates[Number(/\bs="(\d+)"/u.exec(attributes)?.[1] ?? 0)]);
  const number = !type || type === 'n';
  const text = type === 's' ? shared[Number(raw)] ?? '' : type === 'inlineStr' ? texts(inner) : raw === undefined ? '' : type === 'b' ? (raw === '1' ? '是' : '否') : number ? (isDate && Number.isFinite(Number(raw)) ? dateText(Number(raw)) : raw) : decode(raw);
  return { isDate, kind: type === 'b' ? 'yesNo' : number ? 'number' : 'text', text: text.replace(/\s*\n\s*/gu, ' ') };
}

/** Rows of a sheet: `cells` by column, each with its place inside the row's own XML. */
function readRows(xml, book) {
  return [...xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gu)].map((match, index) => {
    const body = match[2] ?? '';
    const cells = [];
    for (const cell of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
      const [whole, attributes, inner = ''] = cell;
      cells[columnOf(/\br="([A-Z]+\d+)"/u.exec(attributes)?.[1] ?? letters(cells.length))] = { at: cell.index, attributes, end: cell.index + whole.length, inner, ...readCell({ attributes, inner }, book) };
    }
    return { at: match.index, attributes: match[1], body, cells, end: match.index + match[0].length, number: Number(/\br="(\d+)"/u.exec(match[1])?.[1] ?? index + 1), text: Array.from(cells, (cell) => cell?.text ?? '').join('\t') };
  });
}

/** The sheets in their order, from the parts of the file as text. */
function readBook(files) {
  if (!files['xl/workbook.xml']) throw new Error('这不是正常的 Excel 表格。');
  const book = { dates: dateStyles(files['xl/styles.xml']), shared: [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/gu)].map((match) => texts(match[1])) };
  const targets = Object.fromEntries([...(files['xl/_rels/workbook.xml.rels'] ?? '').matchAll(/<Relationship\b[^>]*>/gu)].map(([tag]) => [/\bId="([^"]+)"/u.exec(tag)?.[1], /\bTarget="([^"]+)"/u.exec(tag)?.[1]]));
  return [...files['xl/workbook.xml'].matchAll(/<sheet\b[^>]*>/gu)].map(([tag]) => {
    const target = targets[/\br:id="([^"]+)"/u.exec(tag)?.[1]];
    const file = target?.startsWith('/') ? target.slice(1) : `xl/${target}`;
    return { file, name: decode(/\bname="([^"]*)"/u.exec(tag)?.[1] ?? ''), rows: readRows(files[file] ?? '', book) };
  });
}

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/u;
/** A long number (an ID, a phone) or one with a leading zero stays text, or Excel changes it. */
const isNumber = (value) => PLAIN_NUMBER.test(value) && value.replace(/\D/gu, '').length <= 15 && !/^1\d{10}$/u.test(value);
const textCell = (attributes, value) => `<c${attributes} t="inlineStr"><is><t xml:space="preserve">${encode(value)}</t></is></c>`;

/** The cell with other words in it: same look, same kind where the words allow it. */
function cellXml(cell, reference, value) {
  if (cell && /<f\b/u.test(cell.inner)) throw new Error(`${reference} 这一格是公式算出来的，直接改会把公式弄丢。下一步：改它用到的那几格，或请用户在 Excel 里改公式。`);
  const attributes = cell ? cell.attributes.replace(/\s+t="\w*"/u, '').trimEnd() : ` r="${reference}"`;
  if (!value) return `<c${attributes}/>`;
  if (cell?.kind === 'yesNo' && /^[是否]$/u.test(value)) return `<c${attributes} t="b"><v>${value === '是' ? 1 : 0}</v></c>`;
  const date = cell?.isDate ? dateNumber(value) : null;
  if (cell?.isDate && date === null) throw new Error(`${reference} 这一格是日期，「${value}」不是日期。下一步：写成 2026-01-31 这样。`);
  if (date !== null) return `<c${attributes}><v>${date}</v></c>`;
  // A number written as text (a phone number, an ID) stays text.
  return isNumber(value) && !(cell?.kind === 'text' && PLAIN_NUMBER.test(cell.text)) ? `<c${attributes}><v>${value}</v></c>` : textCell(attributes, value);
}

/** The row's new XML when its text becomes `next` (cells still separated by tabs). */
function rowXml(row, next) {
  const values = next.split('\t');
  const before = row.text.split('\t');
  if (values.length !== before.length) throw new Error(`第 ${row.number} 行改完格子数不一样了（原来 ${before.length} 格，改完 ${values.length} 格）。下一步：格子之间的 Tab 要和原来一样多，只换格子里的字。`);
  let body = row.body;
  for (let column = values.length - 1; column >= 0; column -= 1) {
    if (values[column] === before[column]) continue;
    const cell = row.cells[column];
    const xml = cellXml(cell, `${letters(column)}${row.number}`, values[column].trim());
    const place = cell ? [cell.at, cell.end] : [row.cells.slice(column).find(Boolean)?.at ?? row.body.length].flatMap((at) => [at, at]);
    body = body.slice(0, place[0]) + xml + body.slice(place[1]);
  }
  return `<row${row.attributes.replace(/\/$/u, '').trimEnd()}>${body}</row>`;
}

module.exports = { isNumber, letters, readBook, rowXml };
