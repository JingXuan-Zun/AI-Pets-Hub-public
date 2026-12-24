// 12-25 (user): "电脑的控制应该不止这些", files: the newest ones, sizes, words inside, archives, the Recycle
// Bin, printing, Word and Excel, several files on one card. Works in a folder of its own; the
// Recycle Bin and the printer are faked.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { conversationFileTool } from '../src/agent/conversation/conversationFileTools';
import { EXTRA_FILE_ACTIONS, READ_CHARS, sizeText } from '../src/agent/conversation/conversationFileExtras';
import { describeConversationStep } from '../src/agent/conversation/conversationStepLabels';

const require = createRequire(import.meta.url);
const { READERS, WRITERS } = require('../electron/computerControl/officeDocuments.cjs');
const { createFileControlService } = require('../electron/computerControl/fileControlService.cjs');
const { planUnzip, planZip, archiveError } = require('../electron/computerControl/archiveService.cjs');
const { decodeText } = require('../electron/computerControl/fileLooking.cjs');
const { createLocalFileSystemService } = require('../electron/localFileSystemService.cjs');

// --- Word and Excel
const word = READERS['.docx'](WRITERS['.docx']('# 标题 <1>\n正文 & **粗体**\n- 第一点\n| 姓名 | 分数 |\n|---|---|\n| 小明 | 90 |'));
assert.equal(word, '标题 <1>\n正文 & 粗体\n• 第一点\n姓名\t分数\n小明\t90');
const sheet = READERS['.xlsx'](WRITERS['.xlsx']('姓名\t分数\t电话\t编号\n小明\t90.5\t13800001111\t007\n\t-3'));
assert.equal(sheet, '【工作表：Sheet1，3 行】\n姓名\t分数\t电话\t编号\n小明\t90.5\t13800001111\t007\n\t-3', 'a phone number and a leading zero stay as written; an empty first cell keeps its place');
const { strToU8, zipSync } = require('fflate');
const excel = (files: Record<string, string>) => READERS['.xlsx'](zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)]))));
const book = {
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId3" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>日期</t></si><si><r><t>分</t></r><r><t>段</t></r></si></sst>',
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="yyyy&quot;年&quot;m&quot;月&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/></cellXfs></styleSheet>',
  'xl/workbook.xml': '<workbook><sheets><sheet name="A&amp;B" sheetId="1" r:id="rId3"/></sheets></workbook>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>46381</v></c><c r="B2" s="2"><v>46381.5</v></c><c r="C2"><v>46381</v></c><c r="D2" t="b"><v>1</v></c></row></sheetData></worksheet>',
};
assert.equal(excel(book), '【工作表：A&B，2 行】\n日期\t\t分段\n2026-12-25\t2026-12-25 12:00\t46381\t是', 'dates read as dates, plain numbers as numbers');
assert.throws(() => READERS['.docx'](zipSync({ 'a.txt': strToU8('x') })), /不是正常的 Word/u);
assert.equal(decodeText(Buffer.from([0xba, 0xcf, 0xcd, 0xac])), '合同', 'GBK text');

// --- looking through files
const root = mkdtempSync(path.join(tmpdir(), 'pet-files-'));
const file = (...parts: string[]) => path.join(root, ...parts);
mkdirSync(file('sub'));
mkdirSync(file('secret'));
writeFileSync(file('a.txt'), '这里写了合同两个字');
writeFileSync(file('sub', 'big.bin'), Buffer.alloc(5000));
writeFileSync(file('secret', 'key.txt'), '合同');
writeFileSync(file('w.docx'), WRITERS['.docx']('合同正文'));
utimesSync(file('a.txt'), new Date(), new Date(Date.now() + 60_000));
const shell = createLocalFileSystemService({ protectedRoots: [file('secret')] });
const scripts: string[] = [];
let deleted = [{ at: 2, from: root, id: 'r1', name: 'gone.txt', size: 5 }, { at: 9, from: 'D:\\x', id: 'r2', name: 'newest.txt', size: 7 }];
const control = createFileControlService({ dryRun: false, isSensitivePath: (target: string) => target.startsWith(file('secret')), runScript: async (script: string) => {
  scripts.push(script);
  if (/SHEmptyRecycleBin/u.test(script)) { deleted = []; return '{"left":0}'; }
  if (/InvokeVerb/u.test(script)) return '{"back":true}';
  if (/Win32_Printer/u.test(script)) return '{"printer":"HP LaserJet","offline":false,"can":true}';
  return JSON.stringify({ items: deleted });
} });
const recent = await control({ action: 'recent', path: root });
assert.deepEqual(recent.entries.map((entry: { path: string }) => path.basename(entry.path)).sort(), ['a.txt', 'big.bin', 'w.docx'], 'the private folder is not looked into');
assert.equal(path.basename(recent.entries[0].path), 'a.txt', 'newest first');
const size = await control({ action: 'size', path: root });
assert.equal(path.basename(size.entries[0].path), 'sub');
for (let index = 0; index < 60; index += 1) writeFileSync(file('sub', `many${index}.bin`), Buffer.alloc(1000 + index));
const counted = 5000 + Array.from({ length: 60 }, (_, index) => 1000 + index).reduce((sum, bytes) => sum + bytes, 0);
assert.equal((await control({ action: 'size', path: file('sub') })).bytes, counted, 'read many at a time, none lost');
if (globalThis.process.platform === 'win32') {
  const { bigFolderSize } = require('../electron/computerControl/bigFolderSize.cjs');
  const big = await bigFolderSize(root, {});
  const part = big.entries.find((entry: { path: string }) => path.basename(entry.path) === 'sub');
  assert.deepEqual([big.complete, part.bytes, part.kind], [true, counted, 'directory'], 'the fast way for very full folders counts the same');
}
const inside = await control({ action: 'search_content', path: root, query: '合同' });
assert.deepEqual(inside.matches.map((entry: { path: string }) => path.basename(entry.path)).sort(), ['a.txt', 'w.docx'], 'inside Word too, never in the private folder');
assert.equal((await control({ action: 'read_document', path: file('secret', 'key.txt') })).ok, false);
assert.equal((await control({ action: 'size', path: 'relative' })).ok, false);
assert.equal((await control({ action: 'format_disk' })).ok, false);
assert.equal((await control({ action: 'write_document', path: file('w.docx'), text: 'x' })).error, '已经有同名文件了。');
assert.equal((await control({ action: 'write_document', path: file('x.exe'), text: 'x' })).ok, false);

// --- archives: never over something that is there
assert.equal(path.basename(planZip([file('a.txt')], '')), 'a.zip');
writeFileSync(file('a.zip'), 'x');
assert.equal(path.basename(planZip([file('a.txt')], '')), 'a (2).zip');
assert.equal(path.basename(planUnzip(file('sub.tar.gz'), '')), 'sub (2)');
assert.match(archiveError('Encrypted file is unsupported'), /密码/u);
if (globalThis.process.platform === 'win32') {
  const zipped = await control({ action: 'zip', paths: [file('sub'), file('a.txt')], to: file('包 裹.zip') });
  assert.equal(zipped.ok, true, zipped.error);
  const opened = await control({ action: 'unzip', path: zipped.path });
  assert.equal(readFileSync(path.join(opened.path, 'a.txt'), 'utf8'), '这里写了合同两个字');
  assert.equal(readFileSync(path.join(opened.path, 'sub', 'big.bin')).length, 5000);
  const broken = await control({ action: 'unzip', path: file('a.zip') });
  assert.equal(broken.ok, false);
  assert.equal(existsSync(file('a')), false, 'nothing half unpacked is left behind');
}

// --- her side
const cards: { detail: string; irreversible?: boolean; title: string }[] = [];
let yes = true;
const runtime = { requestApproval: async (card: typeof cards[number]) => { cards.push(card); return yes; } } as never;
(globalThis as Record<string, unknown>).window = { desktopPetShell: {
  computerControl: ({ kind, ...request }: { kind: string }) => { assert.equal(kind, 'files'); return control(request); },
  desktopMode: true,
  executeFileManagementAction: (request: unknown) => shell.executeFileManagementAction(request, {}), knownFolders: null,
  listDirectory: async (request: unknown) => shell.listDirectory(request), readTextFile: async (request: unknown) => shell.readTextFile(request),
} };
const run = (args: Record<string, unknown>) => conversationFileTool.run(runtime, args) as Promise<string>;
for (const name of ['1.png', '2.png', '3.png']) writeFileSync(file(name), name);
mkdirSync(file('图片'));
assert.match(await run({ action: 'move', paths: [`${root}\\*.png`], to: file('图片') }), /^已移动 3 个/u);
assert.equal(cards.length, 1, 'three files, one card');
assert.match(await run({ action: 'rename_many', new_names: ['一.png', '二.png', '三.png'], paths: ['1.png', '2.png', '3.png'].map((name) => file('图片', name)) }), /^已改名 3 个/u);
assert.ok(existsSync(file('图片', '三.png')));
assert.match(await run({ action: 'rename_many', new_names: ['x.png'], paths: [`${root}\\图片\\*.png`] }), /一样多/u);
assert.match(await run({ action: 'rename_many', new_names: ['a', 'A'], paths: [file('a.txt'), file('w.docx')] }), /重复/u);
yes = false;
cards.length = 0;
assert.match(await run({ action: 'bin_empty' }), /没有同意/u);
assert.equal(cards[0].irreversible, true, 'emptying the bin asks every time');
assert.match(cards[0].detail, /2 个.*找不回来/u);
assert.ok(!scripts.some((script) => /SHEmptyRecycleBin/u.test(script)), 'a no empties nothing');
yes = true;
assert.match(await run({ action: 'bin_restore', query: 'gone' }), /^找回来了/u);
assert.match(await run({ action: 'bin_restore' }), /newest\.txt/u, 'nothing said: the one deleted last');
assert.match(await run({ action: 'bin_restore', query: 'nothing' }), /没有这个文件/u);
assert.match(await run({ action: 'bin_empty' }), /清空了/u);
cards.length = 0;
assert.match(await run({ action: 'print', path: file('a.txt') }), /HP LaserJet/u);
assert.equal(cards[0].irreversible, true, 'paper does not come back');
assert.match(await run({ action: 'write', path: file('报告.docx'), text: '# 报告\n第一段' }), /^已写好/u);
assert.equal(await run({ action: 'read', path: file('报告.docx') }), '报告\n第一段');
assert.match(await run({ action: 'write', mode: 'append', path: file('报告.docx'), text: 'x' }), /不能追加/u);
writeFileSync(file('gbk.txt'), Buffer.from([0xba, 0xcf, 0xcd, 0xac]));
assert.equal(await run({ action: 'read', path: file('gbk.txt') }), '合同');
// 12-25 (user): "两万字左右的文本给她，她居然分两次才读完".
writeFileSync(file('two.txt'), '字'.repeat(20_000));
assert.equal(await run({ action: 'read', path: file('two.txt') }), '字'.repeat(20_000), 'twenty thousand characters in one go');
writeFileSync(file('long.txt'), '字'.repeat(READ_CHARS + 1000));
assert.match(await run({ action: 'read', path: file('long.txt') }), /offset=60000/u, 'a longer one says how to go on');
assert.equal(await run({ action: 'read', offset: READ_CHARS, path: file('long.txt') }), '字'.repeat(1000));
// Over half a megabyte the older way brings only a part, and did not say so.
writeFileSync(file('book.txt'), `${'字'.repeat(300_000)}完`);
assert.match(await run({ action: 'read', path: file('book.txt') }), /全文 300001 字/u);
assert.equal(await run({ action: 'read', offset: 300_000, path: file('book.txt') }), '完');
// PDF: one with letters, one that only names an old Chinese font, one without any words.
const pdf = (font: string, content: string) => {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${content.length}>>\nstream\n${content}\nendstream`, font, '<</Type/Font/Subtype/CIDFontType0/BaseFont/STSong-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/DW 1000>>'];
  let text = '%PDF-1.4\n';
  const at = objects.map((object, index) => { const here = text.length; text += `${index + 1} 0 obj\n${object}\nendobj\n`; return here; });
  return Buffer.from(`${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${text.length}\n%%EOF`, 'latin1');
};
const letters = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>';
writeFileSync(file('a.pdf'), pdf(letters, 'BT /F1 20 Tf 20 100 Td (Hello PDF) Tj ET'));
assert.equal(await run({ action: 'read', path: file('a.pdf') }), '【第 1 页】\nHello PDF');
assert.match(await run({ action: 'search_content', path: root, query: 'hello pdf' }), /a\.pdf/u, 'found inside a PDF too');
writeFileSync(file('old.pdf'), pdf('<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/GBK-EUC-H/DescendantFonts[6 0 R]>>', 'BT /F1 20 Tf 20 100 Td <D6D0CEC4> Tj ET'));
assert.equal(await run({ action: 'read', path: file('old.pdf') }), '【第 1 页】\n中文', 'the GBK codes of an old PDF');
writeFileSync(file('old2.pdf'), pdf('<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/UniGB-UCS2-H/DescendantFonts[6 0 R]>>', 'BT /F1 20 Tf 20 100 Td <5408540C> Tj ET'));
assert.equal(await run({ action: 'read', path: file('old2.pdf') }), '【第 1 页】\n合同');
writeFileSync(file('old3.pdf'), pdf('<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/Identity-H/DescendantFonts[6 0 R]>>', 'BT /F1 20 Tf 20 100 Td <00220023> Tj ET'));
assert.equal(await run({ action: 'read', path: file('old3.pdf') }), '【第 1 页】\nAB', "written in the font's own numbers");
writeFileSync(file('old4.pdf'), pdf('<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/NoSuch-Table-H/DescendantFonts[6 0 R]>>', 'BT /F1 20 Tf 20 100 Td <D6D0> Tj ET'));
assert.match(await run({ action: 'read', path: file('old4.pdf') }), /^失败/u, 'a table that does not exist: said, not quietly empty');
writeFileSync(file('scan.pdf'), pdf(letters, '0 0 10 10 re f'));
assert.match(await run({ action: 'read', path: file('scan.pdf') }), /全是图片.*look/u);
writeFileSync(file('broken.pdf'), 'not a pdf');
assert.match(await run({ action: 'read', path: file('broken.pdf') }), /^失败/u);
assert.match(await run({ action: 'list', path: file('图片') }), /📄 .*一\.png 5B \d\d-\d\d \d\d:\d\d/u, 'lists say when');
for (const action of Object.keys(EXTRA_FILE_ACTIONS)) assert.equal(describeConversationStep('files', { action }), EXTRA_FILE_ACTIONS[action]);
assert.equal(sizeText(1.5 * 1024 ** 3), '1.50GB');
rmSync(root, { force: true, recursive: true });
console.log('computer files smoke ok');
