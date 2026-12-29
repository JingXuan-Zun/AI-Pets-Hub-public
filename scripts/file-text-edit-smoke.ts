// 12-28 (user: "先把改文件一小段补上"): a few words of a file change and nothing else does — not its
// encoding, its line ends, its fonts or its formulas. Works in a folder of its own.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { conversationFileTool } from '../src/agent/conversation/conversationFileTools';

const require = createRequire(import.meta.url);
const { strFromU8, strToU8, unzipSync, zipSync } = require('fflate');
const { READERS, WRITERS } = require('../electron/computerControl/officeDocuments.cjs');
const { createFileControlService } = require('../electron/computerControl/fileControlService.cjs');
const { createLocalFileSystemService } = require('../electron/localFileSystemService.cjs');
const { decodeTextBytes, encodeText } = require('../electron/textEncoding.cjs');

const root = mkdtempSync(path.join(tmpdir(), 'pet-edit-'));
const file = (name: string) => path.join(root, name);
const put = (name: string, content: string | Uint8Array) => { writeFileSync(file(name), content); return file(name); };
const control = createFileControlService({ dryRun: false, isSensitivePath: (target: string) => target.includes('secret') });
const edit = (name: string, ...edits: object[]) => control({ action: 'edit', edits, path: file(name) });
const says = (name: string) => readFileSync(file(name), 'utf8');

// --- plain text: only the words asked for, line ends and encoding as they were
put('a.txt', '第一行\r\n电话：123\r\n最后一行\r\n');
let result = await edit('a.txt', { find: '电话：123', text: '电话：456\n地址：杭州' });
assert.equal(says('a.txt'), '第一行\r\n电话：456\r\n地址：杭州\r\n最后一行\r\n', 'a new line gets the line end of this file');
assert.deepEqual(result.changes.map((item: { line: number }) => item.line), [2]);
await edit('a.txt', { find: '第一行\n电话：456', text: '第一行\n电话：789' });
assert.match(says('a.txt'), /^第一行\r\n电话：789\r\n/u, 'found although she wrote \\n');
await edit('a.txt', { find: '最后一行', text: '' }, { find: '杭州', text: '上海' });
assert.equal(says('a.txt'), '第一行\r\n电话：789\r\n地址：上海\r\n\r\n', 'two changes at once, an empty text removes');

put('gbk.txt', encodeText('甲方：小明\r\n乙方：小红', 'gbk'));
await edit('gbk.txt', { find: '小红', text: '小刚€' });
assert.deepEqual({ ...decodeTextBytes(readFileSync(file('gbk.txt'))) }, { encoding: 'gbk', text: '甲方：小明\r\n乙方：小刚€' });
result = await edit('gbk.txt', { find: '小明', text: '小明😀' });
assert.match(result.error, /GBK.*存不下「😀」/u);
put('wide.txt', encodeText('音量=1\r\n亮度=2', 'utf16'));
await edit('wide.txt', { find: '亮度=2', text: '亮度=9' });
assert.deepEqual({ ...decodeTextBytes(readFileSync(file('wide.txt'))) }, { encoding: 'utf16', text: '音量=1\r\n亮度=9' });
put('mark.csv', encodeText('a,b', 'utf8-mark'));
await edit('mark.csv', { find: 'b', text: 'c' });
assert.deepEqual([...readFileSync(file('mark.csv')).subarray(0, 4)], [0xef, 0xbb, 0xbf, 0x61], 'the mark Excel needs stays');
put('odd.txt', Buffer.from([0x61, 0xff, 0x62]));
assert.match((await edit('odd.txt', { find: 'a', text: 'c' })).error, /编码比较特殊/u);

// --- not sure where: says so and changes nothing
put('b.txt', '苹果 3 元\n梨 3 元\n苹果 5 元');
result = await edit('b.txt', { find: '3 元', text: '4 元' });
assert.match(result.error, /有 2 处：第 1 行「苹果 3 元」、第 2 行「梨 3 元」.*all: true/u);
result = await edit('b.txt', { find: '苹果 6 元', text: 'x' });
assert.match(result.error, /没有「苹果 6 元」.*最像的是第 1 行：「苹果 3 元」/u);
result = await edit('b.txt', { find: '梨 3 元', text: '梨 8 元' }, { find: '没有这句话的', text: '' });
assert.equal(result.ok, false);
assert.equal(says('b.txt'), '苹果 3 元\n梨 3 元\n苹果 5 元', 'one of two not found: neither is done');
result = await edit('b.txt', { all: true, find: '苹果', text: '香蕉' });
assert.equal(says('b.txt'), '香蕉 3 元\n梨 3 元\n香蕉 5 元');
assert.match((await edit('b.txt', { find: '梨', text: '梨' })).error, /一模一样/u);
for (const [name, expected] of [['x.pdf', /PDF里的字改不了/u], ['x.doc', /老格式的 Word/u], ['x.png', /不是文本文件/u]] as const) {
  put(name, Buffer.from([1, 0, 2]));
  assert.match((await edit(name, { find: 'a', text: 'b' })).error, expected);
}
assert.match((await control({ action: 'edit', edits: [{ find: 'a', text: 'b' }], path: file('secret.txt') })).error, /私密/u);

// --- Word: the words around it keep their look
const part = (name: string, inside: string) => strFromU8(unzipSync(new Uint8Array(readFileSync(file(name))))[inside]);
const run = (text: string, look = '') => `<w:r>${look ? `<w:rPr>${look}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const cell = (text: string) => `<w:tc><w:p>${run(text)}</w:p></w:tc>`;
const body = `<w:p>${run('姓名：')}${run('张', '<w:b/>')}${run('三 &amp; 李四', '<w:i/>')}</w:p><w:p>${run('电话 138')}<w:proofErr w:type="spellStart"/>${run('0000')}</w:p><w:p><w:ins w:id="1"><w:rPr><w:del w:id="2"/></w:rPr></w:ins>${run('留着')}<w:del w:id="3">${run('删掉的').replace(/w:t(?=[ >])/gu, 'w:delText')}</w:del></w:p><w:tbl><w:tr>${cell('数学')}${cell('90')}</w:tr></w:tbl><w:p><w:drawing><wp:posOffset>12345</wp:posOffset></w:drawing>${run('完')}</w:p>`;
put('w.docx', zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`), 'word/media/image1.png': new Uint8Array([1, 2, 3]) }));
assert.equal(READERS['.docx'](readFileSync(file('w.docx'))), '姓名：张三 & 李四\n电话 1380000\n留着\n数学\t90\n完', 'no removed words and no picture positions in what she reads');
result = await edit('w.docx', { find: '姓名：张三 & 李四', text: '姓名：王三 & 李四' }, { find: '电话 1380000', text: '电话 1391111' }, { find: '数学\t90', text: '数学\t95' }, { find: '完', text: '完\n再加一句' });
assert.equal(result.ok, true, result.error);
assert.equal(READERS['.docx'](readFileSync(file('w.docx'))), '姓名：王三 & 李四\n电话 1391111\n留着\n数学\t95\n完\n再加一句');
const xml = part('w.docx', 'word/document.xml');
assert.ok(xml.includes(run('王', '<w:b/>')) && xml.includes(run('三 &amp; 李四', '<w:i/>')), 'bold stays bold, the rest is untouched');
assert.ok(xml.includes('<w:proofErr w:type="spellStart"/>') && xml.includes('<wp:posOffset>12345</wp:posOffset>'));
assert.deepEqual([...unzipSync(new Uint8Array(readFileSync(file('w.docx'))))['word/media/image1.png']], [1, 2, 3], 'pictures stay');
assert.match((await edit('w.docx', { find: '留着\n数学', text: '合在一起' })).error, /跨了段落/u);
put('made.docx', WRITERS['.docx']('# 合同\n甲方：小明\n乙方：小红'));
await edit('made.docx', { find: '小红', text: '小刚' });
assert.equal(READERS['.docx'](readFileSync(file('made.docx'))), '合同\n甲方：小明\n乙方：小刚');

// --- PowerPoint
const slide = (...texts: string[]) => strToU8(`<p:sld>${texts.map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`).join('')}</p:sld>`);
put('p.pptx', zipSync({ 'ppt/slides/slide10.xml': slide('第十页'), 'ppt/slides/slide1.xml': slide('封面', '日期'), 'ppt/slides/slide2.xml': slide('目录') }));
await edit('p.pptx', { find: '目录', text: '大纲' }, { find: '日期', text: '12 月' });
assert.equal(READERS['.pptx'](readFileSync(file('p.pptx'))), '【第 1 页】\n封面\n12 月\n\n【第 2 页】\n大纲\n\n【第 3 页】\n第十页');

// --- Excel: dates stay dates, phone numbers text, formulas are not lost
const sheet = '<row r="1" spans="1:4"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row r="2"><c r="A2" s="1"><v>46381</v></c><c r="B2" s="3"><v>5</v></c><c r="C2"><f>B2*2</f><v>10</v></c><c r="D2" t="s"><v>3</v></c></row><row r="3"/>';
put('t.xlsx', zipSync({
  'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/sharedStrings.xml': strToU8('<sst><si><t>日期</t></si><si><t>数量</t></si><si><t>电话</t></si><si><t>13800001111</t></si></sst>'),
  'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
  'xl/tables/table1.xml': strToU8('<table><tableColumns><tableColumn id="1" name="数量"/></tableColumns></table>'),
  'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="账" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
}));
result = await edit('t.xlsx', { find: '2026-12-25\t5', text: '2027-01-02\t7' }, { find: '13800001111', text: '13900002222' }, { find: '数量\t\t电话', text: '数量\t合计\t电话' });
assert.equal(result.ok, true, result.error);
assert.equal(result.formulas, true);
assert.equal(READERS['.xlsx'](readFileSync(file('t.xlsx'))), '【工作表：账，3 行】\n日期\t数量\t合计\t电话\n2027-01-02\t7\t10\t13900002222');
const cells = part('t.xlsx', 'xl/worksheets/sheet1.xml');
assert.ok(cells.includes('<c r="A2" s="1"><v>46389</v></c><c r="B2" s="3"><v>7</v></c><c r="C2"><f>B2*2</f><v>10</v></c><c r="D2" t="inlineStr">'), cells);
assert.ok(cells.includes('</c><c r="C1" t="inlineStr"><is><t xml:space="preserve">合计</t></is></c><c r="D1"'), 'an empty cell gets its words in the right order');
assert.match(part('t.xlsx', 'xl/workbook.xml'), /<\/sheets><calcPr fullCalcOnLoad="1"\/>/u, 'Excel works the formulas out again');
assert.match((await edit('t.xlsx', { find: '\t10\t', text: '\t99\t' })).error, /C2 这一格是公式/u);
assert.match((await edit('t.xlsx', { find: '数量', text: '个数' })).error, /列标题/u);
assert.match((await edit('t.xlsx', { find: '2027-01-02', text: '明天' })).error, /是日期/u);
assert.match((await edit('t.xlsx', { find: '7\t10', text: '7' })).error, /格子数不一样/u);

// --- the tool: one card for all of it, and which changes are asked about every time
const requests: { detail: string; irreversible?: boolean; title: string }[] = [];
let answer = true;
const runtime = { requestApproval: async (request: { detail: string; irreversible?: boolean; title: string }) => { requests.push(request); return answer; } };
const files = createLocalFileSystemService({ protectedRoots: [file('secret')] });
(globalThis as { window?: unknown }).window = { desktopPetShell: { computerControl: (request: { kind: string }) => control(request), executeFileManagementAction: files.executeFileManagementAction, readTextFile: async (request: object) => files.readTextFile(request) } };
const tool = (args: Record<string, unknown>) => conversationFileTool.run(runtime as never, args) as Promise<string>;
put('c.txt', '早餐：面包\n午餐：米饭');
answer = false;
assert.match(await tool({ action: 'edit', edits: [{ find: '面包', text: '包子' }], path: file('c.txt') }), /用户没有同意/u);
assert.equal(says('c.txt'), '早餐：面包\n午餐：米饭', 'nothing is written before the user agrees');
answer = true;
assert.match(await tool({ action: 'edit', edits: JSON.stringify([{ find: '面包', text: '包子' }]), path: file('c.txt') }), /改好了 c\.txt：1 处（第 1 行）/u);
assert.equal(says('c.txt'), '早餐：包子\n午餐：米饭');
assert.match(requests.at(-1)?.detail ?? '', /第 1 行：「面包」→ 「包子」/u);
assert.equal(requests.at(-1)?.irreversible, false);
await tool({ action: 'edit', edits: { all: true, find: '餐', text: '饭' }, path: file('c.txt') });
assert.equal(requests.at(-1)?.irreversible, true, 'several places: asked every time');
put('run.bat', 'echo 1');
await tool({ action: 'edit', edits: [{ find: '1', text: '2' }], path: file('run.bat') });
assert.equal(requests.at(-1)?.irreversible, true, 'something that runs: asked every time');
assert.match(await tool({ action: 'edit', path: file('c.txt') }), /需要 edits/u);
const asked = requests.length;
assert.match(await tool({ action: 'edit', edits: [{ find: '没有的', text: 'x' }], path: file('c.txt') }), /^失败：文件里没有/u);
assert.equal(requests.length, asked, 'no card for something that cannot be done');
assert.match(await tool({ action: 'read', path: file('wide.txt') }), /亮度=9/u, 'old "Unicode" text files can be read');
await files.executeFileManagementAction({ action: 'write_text_file', destinationPath: file('gbk.txt'), text: '\r\n丙方：小李', writeMode: 'append' });
assert.equal(decodeTextBytes(readFileSync(file('gbk.txt'))).text, '甲方：小明\r\n乙方：小刚€\r\n丙方：小李', 'adding to an old GBK file keeps it GBK');

rmSync(root, { force: true, recursive: true });
console.log('file text edit smoke ok');
