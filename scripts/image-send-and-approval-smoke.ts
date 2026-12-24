// 12-01 general versions: one way to give the user pictures (screen / web / file), and anything said
// while a confirmation card waits is answered without stopping the task.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { HOW_TO_ANSWER, plainApprovalExplanation, sideTalkInstruction } from '../src/components/chat/approvalExplain';
import { readFileSync } from 'node:fs';
import { collectQqRelayOutgoing, createQqRelayState } from '../src/qq-bridge/qqBridgeRelay';
import { getPlatformCapability } from '../src/platform-capabilities/platformCapabilityRegistry';
import { findWebImages, imageSearchUrl, pickScreens, type WebImageResult } from '../src/platform-capabilities/imageSendCapabilities';

const require = createRequire(import.meta.url);

// --- One tool for pictures; the screenshot-only one is gone.
const tool = getPlatformCapability('images.send');
assert.ok(tool, 'images.send is registered');
assert.equal(tool!.risk, 'read', 'the user asked for it: no card');
assert.ok(!getPlatformCapability('screen.screenshot'), 'the screenshot-only tool is gone');
assert.deepEqual(tool!.args.find((arg) => arg.key === 'source')?.enumValues, ['screen', 'web', 'file']);

// Screens.
const sources = [{ id: 'window:1', type: 'window' }, { id: 'screen:0', type: 'screen' }, { id: 'screen:1', type: 'screen' }] as never[];
assert.deepEqual(pickScreens(sources, 'all').map((source: { id: string }) => source.id), ['screen:0', 'screen:1']);
assert.deepEqual(pickScreens(sources, 'secondary').map((source: { id: string }) => source.id), ['screen:1']);

// Web search: strict SafeSearch, falls back to thumbnails, drops pictures that do not match, stops at count.
assert.match(imageSearchUrl('原神 钟离'), /bing\.com\/images\/search\?q=%E5%8E%9F.*adlt=strict/u);
const results: WebImageResult[] = [
  { page: 'https://a.example/1', thumb: 'https://t.example/1', title: '1', url: 'https://img.example/broken.jpg' },
  { page: 'https://a.example/2', thumb: '', title: '2', url: 'https://img.example/wrong.jpg' },
  { page: 'https://a.example/3', thumb: '', title: '3', url: 'https://img.example/good3.jpg' },
  { page: 'https://a.example/4', thumb: '', title: '4', url: 'https://img.example/good4.jpg' },
  { page: 'https://a.example/5', thumb: '', title: '5', url: 'https://img.example/good5.jpg' },
];
const picture = (url: string) => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from(url).toString('base64')}`, mimeType: 'image/jpeg', ok: true, sizeBytes: 5000 });
let resultCalls = 0;
const found = await findWebImages('钟离', 3, {
  check: async (dataUrl) => !Buffer.from(dataUrl.split(',')[1], 'base64').toString().includes('wrong'),
  fetch: async (url) => (url.includes('broken') ? { error: '404', ok: false } as never : picture(url)),
  open: async () => ({ ok: true }),
  results: async () => { resultCalls += 1; return resultCalls === 1 ? [] : results; },
  wait: async () => {},
});
assert.ok(typeof found !== 'string');
if (typeof found !== 'string') {
  assert.equal(found.images.length, 3);
  assert.deepEqual(found.sources, ['https://a.example/1', 'https://a.example/3', 'https://a.example/4'], 'thumbnail fallback used, wrong one dropped, stops at 3');
}
assert.equal(resultCalls, 2, 'waits for the results page to fill in');
const none = await findWebImages('钟离', 2, { check: async () => false, fetch: async (url) => picture(url), open: async () => ({ ok: true }), results: async () => results, wait: async () => {} });
assert.match(String(none), /对得上/u);

// Downloads only from the public web.
const { isPublicHttpUrl, IMAGE_RESULTS_SCRIPT } = require('../electron/browserSearchImages.cjs');
assert.equal(isPublicHttpUrl('https://img.example.com/a.jpg'), true);
for (const blocked of ['http://localhost:3000/x.png', 'http://127.0.0.1/x', 'http://192.168.1.5/cam.jpg', 'http://10.0.0.2/x', 'http://172.20.1.1/x', 'file:///C:/x.png', 'http://router.lan/x', 'http://[::1]/x']) {
  assert.equal(isPublicHttpUrl(blocked), false, blocked);
}
assert.match(IMAGE_RESULTS_SCRIPT, /a\.iusc/u);

// A picture-only chat message goes to the phone.
const outgoing = collectQqRelayOutgoing([
  { attachments: [{ dataUrl: 'data:image/jpeg;base64,AAAA', id: 'a', kind: 'image', mimeType: 'image/jpeg', name: 'x.jpg' }], createdAt: 2000, id: 'pic', petId: 'pet-1', role: 'model', text: '' },
] as never, createQqRelayState(1000), true);
assert.deepEqual(outgoing[0]?.imageDataUrls, ['data:image/jpeg;base64,AAAA']);

// Asking for pictures counts as a request to act (she is reminded if she forgot the tool).
// (Read from the source: the module itself imports Vite-only files.)
const actionSource = /const ACTION_REQUEST = \/(.+)\/u;/u.exec(readFileSync('src/agent/conversation/conversationRequestWords.ts', 'utf8'))![1];
const looksLikeActionRequest = (text: string) => new RegExp(actionSource, 'u').test(text);
for (const text of ['找几张原神钟离的图', '发张猫猫图', '来几张壁纸', '截个图发我', '照片发我']) assert.ok(looksLikeActionRequest(text), text);
assert.equal(looksLikeActionRequest('今天天气不错'), false);

// --- While a card waits: one instruction covers questions about it, other topics and new requests.
const card = { detail: '把 D:\\下载 里的 12 个文件移到 D:\\归档', irreversible: false, title: '移动文件' };
const instruction = sideTalkInstruction(card, '今天天气怎么样');
assert.match(instruction, /移动文件/u);
assert.match(instruction, /12 个文件/u);
assert.match(instruction, /别的事、问别的问题，就正常回答/u);
assert.match(instruction, /等这一步确认完就去做/u);
assert.match(instruction, /不要替他决定/u);
assert.ok(instruction.includes(HOW_TO_ANSWER), 'always ends by saying how to answer');
assert.match(instruction, /用户说：今天天气怎么样$/u);
assert.match(plainApprovalExplanation(card), /还有一步等你确认：移动文件/u);
assert.match(plainApprovalExplanation({ ...card, irreversible: true }), /撤不回来/u);

// --- Background search can be stopped part way.
const stop = new AbortController();
let fetched = 0;
const partial = await findWebImages('钟离', 3, { check: async () => true, fetch: async (url) => { fetched += 1; stop.abort(); return picture(url); }, open: async () => ({ ok: true }), results: async () => results, wait: async () => {} }, stop.signal);
assert.equal(fetched, 1, 'stops after the job is cancelled');
assert.ok(typeof partial !== 'string' && partial.images.length === 1);

// --- On the phone the confirmation question carries the card, so it can be asked in her own words.
const { desktopPetChatStore } = await import('../src/chatStore');
void desktopPetChatStore;
const relayed = collectQqRelayOutgoing([
  { agentLoopRun: { goal: 'x', pendingApproval: { detail: '移动 12 个文件', id: 'card-1', irreversible: false, title: '移动文件' }, status: 'needs-user', steps: [] }, createdAt: 2000, id: 'task', role: 'model', text: '' },
] as never, createQqRelayState(1000), true);
assert.deepEqual(relayed[0]?.approval, { detail: '移动 12 个文件', irreversible: false, title: '移动文件' });
assert.match(relayed[0]?.text ?? '', /需要你确认：移动文件/u, 'the fixed text stays as the fallback');
// Without a model (as here) the fixed sentences are used.
const { composeApprovalAck, composeApprovalQuestion } = await import('../src/components/chat/approvalLines');
const fallbackConfig = { personality: { name: '测试' }, settings: {} } as never;
assert.match(await composeApprovalQuestion(fallbackConfig, null, { title: '删除文件', irreversible: true }), /撤不回/u);
assert.equal(await composeApprovalAck(fallbackConfig, null, 'deny', '删除文件'), '好，这一步不做了。');

console.log('image send + approval side talk smoke ok');
