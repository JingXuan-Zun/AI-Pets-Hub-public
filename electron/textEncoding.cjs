// A text file goes back in the encoding it was written in. Older Chinese programs wrote GBK, some
// Windows ones UTF-16: UTF-8 put into those comes out as garbage in the program that owns the file.

const UTF8_MARK = Buffer.from([0xef, 0xbb, 0xbf]);
const UTF16_MARK = Buffer.from([0xff, 0xfe]);
const startsWith = (bytes, mark) => bytes.length >= mark.length && bytes.subarray(0, mark.length).equals(mark);

/** What the bytes say and how they were written; null when this is not text. */
function decodeTextBytes(bytes) {
  if (startsWith(bytes, UTF16_MARK)) return { encoding: 'utf16', text: bytes.subarray(2).toString('utf16le') };
  if (bytes.includes(0)) return null;
  const marked = startsWith(bytes, UTF8_MARK);
  try {
    return { encoding: marked ? 'utf8-mark' : 'utf8', text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(marked ? bytes.subarray(3) : bytes) };
  } catch {
    return { encoding: 'gbk', text: new TextDecoder('gb18030').decode(bytes) };
  }
}

let gbkCodes = null;
/** Character → its one or two bytes, read off the decoder: there is no GBK encoder in Node. */
function gbkTable() {
  if (gbkCodes) return gbkCodes;
  gbkCodes = new Map([['€', [0x80]]]);
  const decoder = new TextDecoder('gb18030');
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    const row = Buffer.alloc(382);
    const trails = [];
    for (let trail = 0x40; trail <= 0xfe; trail += 1) if (trail !== 0x7f) { row.set([lead, trail], trails.length * 2); trails.push(trail); }
    [...decoder.decode(row.subarray(0, trails.length * 2))].forEach((char, index) => { if (char !== '\uFFFD' && !gbkCodes.has(char)) gbkCodes.set(char, [lead, trails[index]]); });
  }
  return gbkCodes;
}

function encodeGbk(text) {
  const table = gbkTable();
  const bytes = [];
  for (const char of text) {
    if (char.charCodeAt(0) < 0x80) { bytes.push(char.charCodeAt(0)); continue; }
    const code = table.get(char);
    if (!code) throw new Error(`这个文件是老式中文编码（GBK），存不下「${char}」。下一步：换个写法，去掉这个字符。`);
    for (const byte of code) bytes.push(byte);
  }
  return Buffer.from(bytes);
}

function encodeText(text, encoding) {
  if (encoding === 'gbk') return encodeGbk(text);
  if (encoding === 'utf16') return Buffer.concat([UTF16_MARK, Buffer.from(text, 'utf16le')]);
  return encoding === 'utf8-mark' ? Buffer.concat([UTF8_MARK, Buffer.from(text, 'utf8')]) : Buffer.from(text, 'utf8');
}

module.exports = { decodeTextBytes, encodeText };
