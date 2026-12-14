// Fixes from the 2026-11-05 stability tests (interference / long chain / interruption).
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyLoopActionRisk } from '../src/agent/loop/loopApproval';
import { SIGN_IN_TITLE, SIGN_IN_WALL } from '../src/agent/conversation/desktopDeadEnds';
// The desktop failure words joined the one fallback list (audit 12-01, item 5).
import { FAILED_OUTPUT as FAILED_RESULT, redactTypedText } from '../src/agent/conversation/conversationTools';
import { HER_BROWSER_REQUEST } from '../src/agent/conversation/conversationRequestHints';

// "用你的浏览器查" sends web_search back to her own browser (2026-11-06).
for (const said of ['用你的浏览器查一下 Node.js 的版本', '帮我做个表格：1）用你的浏览器查一下 Electron 的版本；2）……', '用你自己的浏览器打开B站', '在你的浏览器里看看', '你打开网页查查天气']) {
  assert.ok(HER_BROWSER_REQUEST.test(said), said);
}
for (const said of ['查一下 Node.js 的版本', '我的浏览器卡住了', '帮我搜搜明天的天气', '打开网页版微信']) {
  assert.ok(!HER_BROWSER_REQUEST.test(said), said);
}

const require = createRequire(import.meta.url);

// Enter after typing: a new line in an editor, possibly "send" anywhere else.
const typed = { action: 'type_text', text: '中断测试' } as const;
const enter = { action: 'press_keys', keys: '{ENTER}' } as const;
assert.equal(classifyLoopActionRisk(enter, { previousAction: typed, windowProcessName: 'Notepad' }).risk, 'scope');
assert.equal(classifyLoopActionRisk(enter, { previousAction: typed, windowProcessName: 'Code.exe' }).risk, 'scope');
assert.equal(classifyLoopActionRisk(enter, { previousAction: typed, windowProcessName: 'QQ' }).risk, 'confirm', 'chat apps still ask');
assert.equal(classifyLoopActionRisk(enter, { previousAction: typed, windowProcessName: 'chrome' }).risk, 'confirm');
assert.equal(classifyLoopActionRisk(enter, { previousAction: typed }).risk, 'confirm', 'unknown window still asks');
assert.equal(classifyLoopActionRisk({ action: 'press_keys', keys: '%{F4}' }, { windowProcessName: 'Notepad' }).risk, 'confirm', 'Alt+F4 always asks');
// 12-08 (user): logging in asked at every step. Enter after a sign-in or search field: no question;
// after a comment / message field or in a chat app: asked every time; an unknown field: asked, but
// "今天都允许" covers it (soft).
const after = (field: string, process = 'chrome') => classifyLoopActionRisk(enter, { previousAction: typed, previousLabel: field, windowProcessName: process });
for (const field of ['密码', '请输入账号', '手机号/邮箱', '验证码', '搜索', 'Password', 'Username', 'Search Bilibili']) assert.equal(after(field).risk, 'scope', field);
for (const field of ['发条友善的评论', '写下你的留言', '发送消息', 'Add a comment', 'Message']) assert.deepEqual([after(field).risk, after(field).soft], ['confirm', undefined], field);
assert.deepEqual([after('密码', 'QQ').risk, after('密码', 'QQ').soft], ['confirm', undefined], 'a chat app sends whatever the field');
assert.deepEqual([after('').risk, after('').soft], ['confirm', true], 'unknown field: asked, covered by 今天都允许');
assert.equal(classifyLoopActionRisk({ action: 'click' }, { elementLabel: '提交订单' }).risk, 'confirm', 'paying still asks');
// What she typed (a password) is not kept in the saved step record.
const redacted = redactTypedText({ arguments: JSON.stringify({ target: '3', text: 'hunter2-secret' }), name: 'type_text' });
assert.ok(!redacted.includes('hunter2') && redacted.includes('14 个字，已隐藏') && redacted.includes('"target":"3"'));
assert.equal(redactTypedText({ arguments: '{"window":"记事本"}', name: 'read_window' }), '{"window":"记事本"}');


// Sign-in / activation walls.
for (const title of ['versions.csv - Excel (未经授权产品)', '登录以设置 Office', 'Microsoft Office 激活向导', '输入产品密钥', 'Unlicensed Product', 'Sign in to set up Office', '登录']) {
  assert.ok(SIGN_IN_WALL.test(title) || SIGN_IN_TITLE.test(title), title);
}
for (const title of ['*第二轮测试 - Notepad', '哔哩哔哩 (゜-゜)つロ 干杯~', 'QQ', '登录记录.txt - Notepad', 'Calculator']) {
  assert.ok(!SIGN_IN_WALL.test(title) && !SIGN_IN_TITLE.test(title), title);
}
assert.ok(FAILED_RESULT.test('结果：失败，点击没有生效'));
assert.ok(!FAILED_RESULT.test('结果：已点击'));

// Opening files: documents yes, programs and scripts never.
const { createKnownFoldersService } = require('../electron/knownFoldersIpcHandlers.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-file-'));
const doc = path.join(dir, 'a.csv');
const script = path.join(dir, 'b.ps1');
fs.writeFileSync(doc, 'x');
fs.writeFileSync(script, 'x');
const service = createKnownFoldersService({ app: { getPath: () => dir }, projectRoot: dir });
const opened: string[] = [];
const shell = { openPath: async (target: string) => { opened.push(target); return ''; } };
const spawned: string[][] = [];
const fakeSpawn = (command: string, args: string[]) => { spawned.push([command, ...args]); return { unref() {} }; };

(async () => {
  assert.deepEqual(await service.openFile(shell, doc, undefined, fakeSpawn), { app: 'default', ok: true, path: doc });
  assert.deepEqual(await service.openFile(shell, doc, '记事本', fakeSpawn), { app: 'notepad', ok: true, path: doc });
  assert.deepEqual(spawned, [['notepad.exe', doc]]);
  await assert.rejects(service.openFile(shell, script, undefined, fakeSpawn), /程序或脚本/u);
  await assert.rejects(service.openFile(shell, dir, undefined, fakeSpawn), /文件夹/u);
  await assert.rejects(service.openFile(shell, 'relative.txt', undefined, fakeSpawn), /绝对路径/u);
  // Any program is looked up now; with no program list (this test) Excel is not found, and it says so.
  await assert.rejects(service.openFile(shell, doc, 'excel', fakeSpawn), /没找到能打开文件的程序「excel」/u);
  assert.deepEqual(opened, [doc]);
  fs.rmSync(dir, { force: true, recursive: true });
  console.log('stability findings smoke ok: 35 checks');
})();
