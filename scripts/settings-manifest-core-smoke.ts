// Audit 12-01 item 14 (2026-12-03): app settings no hand-written tool covers are in the manifest,
// so she finds them by what the user says and changes them within the page's limits.
import assert from 'node:assert/strict';
import '../src/settings-manifest/coreSettingDefinitions';
import { findSettings, getSetting, parseSettingValue } from '../src/settings-manifest/settingsManifest';
import { DEFAULT_CONFIG } from '../src/constants';

const ids = (query: string) => findSettings(query).map((item) => item.id);
assert.ok(ids('群聊说慢一点').includes('groupChat.turnDelay'), '群聊 → the delay between characters');
assert.ok(ids('上网学习').includes('web.learningEnabled'));
assert.ok(ids('联网搜索').includes('web.searchEnabled'));
assert.ok(ids('桌面图标').includes('pet.desktopIconPlay'));

const config = DEFAULT_CONFIG;
const delay = getSetting('groupChat.turnDelay')!;
const slow = delay.write(config, 99_000);
assert.equal(slow.settings.groupChatTurnDelayMs, 30_000, 'kept within the page limits (5–30 s)');
assert.equal(delay.format?.(12_000), '12 秒');

const history = getSetting('chat.historyLength')!;
assert.equal(history.read(config), '8192');
const parsed = parseSettingValue(history, config, '16384');
assert.ok('value' in parsed);
assert.equal(history.write(config, (parsed as { value: string }).value).settings.memoryDepth, 16384);

// Changing what she does asks first; looks and habits change at once.
assert.equal(getSetting('web.learningEnabled')!.risk, 'change');
assert.equal(getSetting('pet.physics')!.risk, 'personal');
console.log('settings manifest core smoke ok');
