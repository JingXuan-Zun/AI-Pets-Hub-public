// 12-03 (user): she agreed to things she could not do. Now a standing request makes her check her
// tools and settings first; what nothing can do goes on the 缺的能力 list instead of a promise.
import assert from 'node:assert/strict';
import { addCapabilityGap, CAPABILITY_GAP_MAX, listCapabilityGaps, removeCapabilityGap, setCapabilityGapStatus } from '../src/capability-gaps/capabilityGaps';
import { CAPABILITY_GAP_CAPABILITIES } from '../src/capability-gaps/capabilityGapCapabilities';
import { looksLikeStandingRequest } from '../src/agent/conversation/conversationToolStream';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';
import { DEFAULT_CONFIG } from '../src/constants';
import type { PetConfig } from '../src/types';

let config: PetConfig = DEFAULT_CONFIG;
const first = addCapabilityGap(config, { missing: '浏览器工具没有关闭动作', petId: 'primary', wanted: '用完浏览器后关掉它' }, 1000);
assert.equal(first.repeated, false);
const again = addCapabilityGap(first.config, { missing: '还是没有关闭动作', petId: 'primary', wanted: '用完浏览器后，关掉它。' }, 2000);
assert.equal(again.repeated, true, 'the same wish is counted, not listed twice');
assert.equal(listCapabilityGaps(again.config).length, 1);
assert.equal(again.gap.count, 2);
config = setCapabilityGapStatus(again.config, again.gap.id, 'done');
assert.equal(listCapabilityGaps(config)[0].status, 'done');
assert.equal(addCapabilityGap(config, { missing: 'x', petId: 'primary', wanted: '用完浏览器后关掉它' }, 3000).repeated, false, 'asked again after it was marked done: a new entry');
assert.equal(listCapabilityGaps(removeCapabilityGap(config, again.gap.id)).length, 0);
let full: PetConfig = DEFAULT_CONFIG;
for (let index = 0; index < CAPABILITY_GAP_MAX + 5; index += 1) full = addCapabilityGap(full, { missing: 'm', petId: 'p', wanted: `愿望${index}` }, index).config;
assert.equal(listCapabilityGaps(full).length, CAPABILITY_GAP_MAX, 'bounded');

// Her tool writes to the list and tells her not to promise.
const note = CAPABILITY_GAP_CAPABILITIES.find((item) => item.id === 'abilities.note_missing')!;
const ref = { current: DEFAULT_CONFIG };
let saved: PetConfig | null = null;
const result = await note.run({ configRef: ref, onUpdateConfig: (next) => { saved = next; }, petId: 'primary' }, { missing: '没有定时发微信的工具', wanted: '每天早上给我发天气' });
assert.ok(result.ok && /做不到/u.test(result.text));
assert.equal(listCapabilityGaps(saved!).length, 1);
assert.equal(note.risk, 'personal', 'no confirmation card for writing it down');
assert.ok(listPlatformCapabilities().some((item) => item.id === 'abilities.note_missing'), 'registered');

// Standing requests earn the check; ordinary chat does not.
for (const text of ['以后用完浏览器记得关掉', '每次放完歌都把音量调回来', '下次提醒我喝水', '记得帮我把文件存好', '用完就把浏览器关了']) assert.ok(looksLikeStandingRequest(text), text);
for (const text of ['我看完电影了', '你还记得吗', '今天好累啊', '记得吗那天的事']) assert.ok(!looksLikeStandingRequest(text), text);
console.log('capability gaps smoke ok');
