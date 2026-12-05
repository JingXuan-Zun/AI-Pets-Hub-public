// 12-03: she can switch whether group chat goes on by itself ("群聊别无限续聊"), the last open item
// of audit 12-01 item 14. Outside the desktop app the chat state changes directly.
import assert from 'node:assert/strict';

// Not the desktop app: no shell bridge on window, so the chat state changes directly.
Object.assign(globalThis, { window: {} });
const { desktopPetChatStore } = await import('../src/chatStore');
const { BUILTIN_PLATFORM_CAPABILITIES } = await import('../src/platform-capabilities/builtinPlatformCapabilities');

const tool = BUILTIN_PLATFORM_CAPABILITIES.find((capability) => capability.id === 'chat.group_continuation');
assert.ok(tool, 'the tool is offered');
assert.equal(tool!.risk, 'personal', 'no confirmation needed (only how the group chat goes on)');
assert.match(tool!.description, /群聊别无限续聊/u, 'she knows how people ask for it');

const context = {} as never;
const on = await tool!.run(context, { mode: 'infinite' });
assert.equal(on.ok, true);
assert.equal(desktopPetChatStore.getState().groupChatContinuationMode, 'infinite');
const off = await tool!.run(context, { mode: 'single-round' });
assert.equal(off.ok, true);
assert.equal(desktopPetChatStore.getState().groupChatContinuationMode, 'single-round');
assert.match(off.text, /停下/u, 'she is told a running chat stops after this turn');
const bad = await tool!.run(context, { mode: 'forever' });
assert.equal(bad.ok, false);
console.log('group continuation tool smoke ok');
