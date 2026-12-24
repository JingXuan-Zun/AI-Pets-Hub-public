// Audit 12-01 item 4: whether a confirmed step can be taken back is declared by the tool itself,
// not guessed from words in its title. Words are only the fallback, and only make it stricter.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

Object.assign(globalThis, { window: { addEventListener() {}, clearInterval, localStorage: { getItem: () => null, removeItem() {}, setItem() {} }, removeEventListener() {}, setInterval } });

const { isIrreversibleApproval } = await import('../src/agent/approval/dailyApproval');

// Fallback words now catch the phrasings that slipped through.
for (const title of ['发个微信给妈妈', '发条消息给小李', '撤回刚才那条', '申请退款', '取关这个账号', '发送邮件']) assert.ok(isIrreversibleApproval(title), title);
assert.equal(isIrreversibleApproval('打开记事本'), false);

// The generic step passes the tool's own declaration on to the confirmation.
const tools = ['conversationToolRunner', 'tools/capabilityTools', 'tools/memoryTool'].map((file) => readFileSync(`src/agent/conversation/${file}.ts`, 'utf8')).join('\n');
assert.match(tools, /requestApproval\(\{ detail: confirmation, irreversible: tool\.irreversible\?\.\(args\), title: confirmation \}\)/u);
assert.match(tools, /irreversible: \(args\) => args\.action === 'forget'/u, 'forgetting is declared not undoable');
assert.match(tools, /capability\.irreversible \? \{ irreversible: capability\.irreversible \}/u, 'capabilities pass theirs on');
// The runtime keeps a declared value and only falls back to words when there is none.
const runtime = readFileSync('src/components/chat/runController/conversationChatRuntime.ts', 'utf8');
assert.match(runtime, /irreversible: input\.irreversible \?\? isIrreversibleApproval\(/u);

// Commands and extension tools: not undoable unless they say so.
const bridge = readFileSync('src/agent/conversation/conversationAgentBridgeTools.ts', 'utf8');
assert.match(bridge, /irreversible: \(args\) => !isReadOnlyCommand\(str\(args, 'command'\)\)/u, 'a changing command asks every time');
assert.match(bridge, /irreversible: \(args\) => str\(args, 'action'\) === 'call' && !isDeclaredUndoableMcpTool\(/u, 'an extension tool asks every time unless declared undoable');
const registry = readFileSync('src/agent/agentMcpRegistry.ts', 'utf8');
assert.match(registry, /destructiveHint === false\) declaredUndoableTools\.add\(key\)/u, 'destructiveHint: false makes an extension tool undoable');

// Capabilities that cannot be taken back say so.
for (const [file, id] of [['src/platform-capabilities/dataCapabilities.ts', 'data.restore'], ['src/platform-capabilities/knowledgeCapabilities.ts', 'knowledge.remove'], ['src/plugins/apiPlugins.ts', 'plugins.call_api']]) {
  const source = readFileSync(file, 'utf8').replace(/\r\n/gu, '\n');
  assert.match(source, new RegExp(`id: '${id.replace('.', '\\.')}',\\n.*\\n  irreversible: \\(\\) => true,`, 'u'), id);
}

console.log('irreversible declaration smoke ok');
