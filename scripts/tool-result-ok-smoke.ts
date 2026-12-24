// Audit 12-01 item 5: a tool says itself whether its step worked and whether to stop and ask;
// the opening words of the text are only the fallback for older tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAILED_OUTPUT, toolOutputOk } from '../src/agent/conversation/conversationTools';

// The tool's own word wins.
assert.equal(toolOutputOk({ content: '没有找到窗口「记事本」。', ok: false }), false);
assert.equal(toolOutputOk({ content: '页面上写着：无法连接到服务器（这是网页内容）', ok: true }), true, 'words inside a good result do not make it a failure');
assert.equal(toolOutputOk({ content: 'open_url 需要以 http:// 或 https:// 开头的网址。', ok: false }), false);
// Fallback for plain text (older tools): one list now, including the desktop ones.
assert.equal(toolOutputOk('失败：没有权限'), false);
assert.equal(toolOutputOk('没有找到窗口「画图」。'), false, 'was counted as done before');
assert.equal(toolOutputOk('已经打开了记事本'), true);
assert.ok(FAILED_OUTPUT.test('还不知道在哪个窗口按键'));

// The pieces use it.
const desktop = ['DeadEndCheck', 'InputTools', 'ReadTools', 'Session', 'WindowTools'].map((part) => readFileSync(`src/agent/conversation/desktop/desktop${part}.ts`, 'utf8')).join('\n');
assert.doesNotMatch(desktop, /FAILED_RESULT/u, 'the second failure list is gone');
assert.match(desktop, /failuresInARow = toolOutputOk\(result\) \? 0 : failuresInARow \+ 1;/u);
assert.match(desktop, /没有找到窗口「\$\{query\}」。用 list_windows 看看有哪些，或 launch_app 打开它。`, ok: false \}/u);
assert.match(desktop, /stopAndAsk: true \}/u, 'dead ends say stop and ask');
assert.doesNotMatch(desktop, /if \(refusal\) return \{ content: refusal \};/u, 'refusals are failures');
const bridge = readFileSync('src/agent/conversation/conversationAgentBridgeTools.ts', 'utf8');
assert.match(bridge, /if \(typeof call === 'string'\) return \{ content: call, ok: false \};/u, 'wrong arguments are a failure');
assert.match(bridge, /return \{ content: formatResult\(result, spec\.maxResultChars\), ok: result\.ok !== false \};/u);
const stream = readFileSync('src/agent/conversation/conversationLoopOutcome.ts', 'utf8');
assert.match(stream, /result\.stopAndAsk \|\| STOP_AND_ASK\.test/u, 'the flag first, the words as fallback');

console.log('tool result ok smoke ok');
