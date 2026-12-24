const { strFromU8, strToU8, unzipSync, zipSync } = require('fflate');

// Word, Excel and PowerPoint files are zipped XML: enough of it is read here to know what a document
// says, and a plain Word or Excel file can be written (12-25). No program has to be opened for it.

const MAX_UNPACKED = 200 * 1024 * 1024;
const decode = (text) => text.replace(/&(?:lt|gt|quot|apos|amp|#(\d+)|#x([\da-f]+));/giu, (entity, decimal, hex) => (decimal || hex ? String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)) : { '&amp;': '&', '&apos;': "'", '&gt;': '>', '&lt;': '<', '&quot;': '"' }[entity.toLowerCase()]));
const encode = (text) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '').replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');

function unpack(bytes, wanted) {
  let total = 0;
  const files = unzipSync(bytes, { filter: (file) => {
    if (!wanted.test(file.name)) return false;
    total += file.originalSize;
    if (total > MAX_UNPACKED) throw new Error('这个文件解开后太大了。');
    return true;
  } });
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
}

const byNumber = (a, b) => Number(/(\d+)\.xml$/u.exec(a)?.[1]) - Number(/(\d+)\.xml$/u.exec(b)?.[1]);

function readDocx(bytes) {
  const xml = unpack(bytes, /^word\/document\.xml$/u)['word/document.xml'];
  if (!xml) throw new Error('这不是正常的 Word 文档。');
  return decode(xml
    .replace(/<w:tbl>[\s\S]*?<\/w:tbl>/gu, (table) => table.replace(/<\/w:p>(?=\s*<\/w:tc>)/gu, '').replace(/<\/w:p>/gu, ' ').replace(/<\/w:tc>\s*(?=<w:tc[ >])/gu, '\t').replace(/<\/w:tr>/gu, '\n'))
    .replace(/<w:(?:del|instrText)\b[^>]*>[\s\S]*?<\/w:(?:del|instrText)>/gu, '')
    .replace(/<w:tab\/>/gu, '\t').replace(/<w:(?:br|cr)\b[^>]*\/>/gu, '\n').replace(/<\/w:p>/gu, '\n').replace(/<[^>]+>/gu, '')).replace(/\n{3,}/gu, '\n\n').trim();
}

function readPptx(bytes) {
  const files = unpack(bytes, /^ppt\/slides\/slide\d+\.xml$/u);
  const slides = Object.keys(files).sort(byNumber);
  if (!slides.length) throw new Error('这不是正常的 PPT。');
  return slides.map((name, index) => `【第 ${index + 1} 页】\n${[...files[name].matchAll(/<a:p>[\s\S]*?<\/a:p>/gu)].map(([paragraph]) => decode([...paragraph.matchAll(/<a:t>([\s\S]*?)<\/a:t>/gu)].map((match) => match[1]).join(''))).filter(Boolean).join('\n')}`).join('\n\n');
}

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

const column = (reference) => [...(/^[A-Z]+/u.exec(reference)?.[0] ?? 'A')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

function readXlsx(bytes) {
  const files = unpack(bytes, /^xl\/(?:workbook\.xml|styles\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/u);
  if (!files['xl/workbook.xml']) throw new Error('这不是正常的 Excel 表格。');
  const texts = (xml) => decode([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/gu, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gu)].map((match) => match[1]).join(''));
  const shared = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/gu)].map((match) => texts(match[1]));
  const dates = dateStyles(files['xl/styles.xml']);
  const targets = Object.fromEntries([...(files['xl/_rels/workbook.xml.rels'] ?? '').matchAll(/<Relationship\b[^>]*>/gu)].map(([tag]) => [/\bId="([^"]+)"/u.exec(tag)?.[1], /\bTarget="([^"]+)"/u.exec(tag)?.[1]]));
  const sheets = [...files['xl/workbook.xml'].matchAll(/<sheet\b[^>]*>/gu)].map(([tag]) => ({ name: decode(/\bname="([^"]*)"/u.exec(tag)?.[1] ?? ''), path: targets[/\br:id="([^"]+)"/u.exec(tag)?.[1]] }));
  return sheets.map(({ name, path }) => {
    const xml = files[path?.startsWith('/') ? path.slice(1) : `xl/${path}`] ?? '';
    const rows = [...xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/gu)].map(([, body = '']) => {
      const cells = [];
      for (const [, attributes, inner = ''] of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
        const type = /\bt="(\w+)"/u.exec(attributes)?.[1];
        const raw = /<v>([\s\S]*?)<\/v>/u.exec(inner)?.[1];
        const style = Number(/\bs="(\d+)"/u.exec(attributes)?.[1] ?? 0);
        const value = type === 's' ? shared[Number(raw)] ?? '' : type === 'inlineStr' ? texts(inner) : raw === undefined ? '' : type === 'b' ? (raw === '1' ? '是' : '否') : !type || type === 'n' ? (dates[style] && Number.isFinite(Number(raw)) ? dateText(Number(raw)) : raw) : decode(raw);
        cells[column(/\br="([A-Z]+\d+)"/u.exec(attributes)?.[1] ?? `A${cells.length}`)] = value.replace(/\s*\n\s*/gu, ' ');
      }
      return Array.from(cells, (value) => value ?? '').join('\t');
    });
    return `【工作表：${name}，${rows.length} 行】\n${rows.join('\n').trimEnd()}`;
  }).join('\n\n');
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pack = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(XML + xml)])));
const packageRels = (target) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="${target}"/></Relationships>`;
const types = (parts) => `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${parts.map(([name, type]) => `<Override PartName="${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}</Types>`;

/** Lines of text; "# " to "### " are headings, "- " a point, "a | b" lines a table. */
function writeDocx(text) {
  const run = (value) => value.split(/(\*\*[^*]+\*\*)/u).filter(Boolean).map((part) => (/^\*\*[^*]+\*\*$/u.test(part) ? `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${encode(part.slice(2, -2))}</w:t></w:r>` : `<w:r><w:t xml:space="preserve">${encode(part)}</w:t></w:r>`)).join('');
  const paragraph = (value, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${value ? run(value) : ''}</w:p>`;
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => `<w:${side} w:val="single" w:sz="4" w:color="999999"/>`).join('');
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  const body = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*\|.*\|\s*$/u.test(line)) {
      const rows = [];
      for (; /^\s*\|.*\|\s*$/u.test(lines[index] ?? ''); index += 1) if (!/^[\s|:-]+$/u.test(lines[index])) rows.push(lines[index].trim().slice(1, -1).split('|').map((cell) => cell.trim()));
      index -= 1;
      body.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${rows.map((cells) => `<w:tr>${cells.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`, paragraph(''));
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/u.exec(line);
    body.push(heading ? paragraph(heading[2], `Heading${heading[1].length}`) : paragraph(line.replace(/^(\s*)[-*]\s+/u, '$1• ')));
  }
  const style = (id, name, size, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/>${extra}</w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  return pack({
    '[Content_Types].xml': types([['/word/document.xml', 'wordprocessingml.document.main'], ['/word/styles.xml', 'wordprocessingml.styles']]),
    '_rels/.rels': packageRels('word/document.xml'),
    'word/_rels/document.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="微软雅黑"/><w:sz w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Heading1', 'heading 1', 36, '<w:outlineLvl w:val="0"/>')}${style('Heading2', 'heading 2', 30, '<w:outlineLvl w:val="1"/>')}${style('Heading3', 'heading 3', 26, '<w:outlineLvl w:val="2"/>')}</w:styles>`,
  });
}

const letters = (index) => (index >= 26 ? letters(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));

/** One line per row; cells by tab, or by comma when there is no tab. */
function writeXlsx(text) {
  const lines = text.replace(/\r\n?/gu, '\n').replace(/\n+$/u, '').split('\n');
  const separator = lines.some((line) => line.includes('\t')) ? '\t' : ',';
  const cell = (value, reference) => {
    // A long number (an ID, a phone) or one with a leading zero stays text, or Excel changes it.
    if (/^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/u.test(value) && value.replace(/\D/gu, '').length <= 15 && !/^1\d{10}$/u.test(value)) return `<c r="${reference}"><v>${value}</v></c>`;
    return value ? `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${encode(value)}</t></is></c>` : '';
  };
  const rows = lines.map((line, row) => `<row r="${row + 1}">${line.split(separator).map((value, index) => cell(value.trim(), `${letters(index)}${row + 1}`)).join('')}</row>`).join('');
  return pack({
    '[Content_Types].xml': types([['/xl/workbook.xml', 'spreadsheetml.sheet.main'], ['/xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet']]),
    '_rels/.rels': packageRels('xl/workbook.xml'),
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELATIONS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
  });
}

const READERS = { '.docx': readDocx, '.pptx': readPptx, '.xlsx': readXlsx, '.xlsm': readXlsx };
const WRITERS = { '.docx': writeDocx, '.xlsx': writeXlsx };

module.exports = { READERS, WRITERS };
