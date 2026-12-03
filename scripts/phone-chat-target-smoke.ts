// 2026-12-03: a phone message stays in the phone's own conversation (private by default), whatever
// page the PC chat window shows; only a switch she makes because the user asked changes it.
import assert from 'node:assert/strict';

const data = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  clear: () => data.clear(), getItem: (key: string) => data.get(key) ?? null, key: () => null, get length() { return data.size; },
  removeItem: (key: string) => { data.delete(key); }, setItem: (key: string, value: string) => { data.set(key, value); },
} as Storage;

const { desktopPetChatStore } = await import('../src/chatStore');
const { noteCharacterChatSwitch, phoneChatTarget, sendInPhoneConversation } = await import('../src/phoneChatTarget');

const config = { companionPets: [{ enabled: true, id: 'pet-b' }], enabled: true } as never;

desktopPetChatStore.setActivePetId('primary');
desktopPetChatStore.setChatMode('single');
// The user browses the PC window's group page; a QQ message still goes to the private chat.
desktopPetChatStore.setChatMode('group');
let sentIn: string[] = [];
await sendInPhoneConversation(config, async () => { const s = desktopPetChatStore.getState(); sentIn.push(`${s.chatMode}:${s.activePetId}`); });
assert.deepEqual(sentIn, ['single:primary'], 'private, with her character');

// A click on the PC during her answer does not change the phone's target.
sentIn = [];
await sendInPhoneConversation(config, async () => { desktopPetChatStore.setChatMode('group'); });
await sendInPhoneConversation(config, async () => { const s = desktopPetChatStore.getState(); sentIn.push(s.chatMode); });
assert.deepEqual(sentIn, ['single'], 'still private');

// "切换群聊" on the phone: she switches with her tool, and the phone stays in the group after that.
await sendInPhoneConversation(config, async () => { desktopPetChatStore.setChatMode('group'); noteCharacterChatSwitch(); });
assert.equal(phoneChatTarget(config).mode, 'group');
desktopPetChatStore.setChatMode('single'); // the PC window goes back to a private chat
sentIn = [];
await sendInPhoneConversation(config, async () => { sentIn.push(desktopPetChatStore.getState().chatMode); });
assert.deepEqual(sentIn, ['group'], 'the phone keeps the group it asked for');

// And back to her alone when asked.
await sendInPhoneConversation(config, async () => { desktopPetChatStore.setChatMode('single'); noteCharacterChatSwitch(); });
assert.equal(phoneChatTarget(config).mode, 'single');
console.log('phone chat target smoke ok');
