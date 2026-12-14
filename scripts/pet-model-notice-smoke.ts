// "换模型" notices (12-08): her own model unreachable -> one line in her chat (relayed to the phone
// like her replies); back again -> one line; nothing on every reply in between.
import assert from 'node:assert/strict';
import { desktopPetChatStore } from '../src/chatStore';
import { collectQqRelayOutgoing, createQqRelayState } from '../src/qq-bridge/qqBridgeRelay';
import { notePetModelFallback, notePetModelWorking, resetPetModelHealth } from '../src/settings/petModelHealth';
import { profileKeyReference, setPetApiProfile, settingsForPet } from '../src/settings/apiProfiles';
import type { PetConfig } from '../src/types';

type Settings = PetConfig['settings'];
const base = {
  apiProfiles: [
    { apiKey: profileKeyReference('api-ds'), customApiUrl: 'https://ds.example/v1', customModelName: 'deepseek-chat', geminiApiUrl: '', id: 'api-ds', llmModel: '', llmProvider: 'openai', name: 'DeepSeek', savedAt: 1 },
    { apiKey: profileKeyReference('api-gm'), customApiUrl: '', customModelName: '', geminiApiUrl: 'https://gm.example', id: 'api-gm', llmModel: 'gemini-x', llmProvider: 'gemini', name: 'Gemini', savedAt: 2 },
  ],
  customApiKey: profileKeyReference('api-ds'),
  customApiUrl: 'https://ds.example/v1',
  customModelName: 'deepseek-chat',
  llmProvider: 'openai',
} as unknown as Settings;

// Her settings say whose model it is and what the global one is called.
const hers = settingsForPet({ ...base, ...setPetApiProfile(base, 'p1', 'api-gm') } as Settings, 'p1');
assert.deepEqual(hers.petModelInfo, { globalName: 'DeepSeek', ownName: 'Gemini', petId: 'p1' });
assert.equal(hers.petModelFallback?.petModelInfo, undefined);
assert.equal(settingsForPet(base, 'p2').petModelInfo, undefined, 'no own model, no notice');

resetPetModelHealth();
const since = Date.now() - 1;
const relay = createQqRelayState(since);
const lines = () => desktopPetChatStore.getState().messages.filter((message) => message.petId === 'p1' && /【换模型】/u.test(message.text ?? '')).map((message) => message.text);

assert.equal(notePetModelWorking(hers.petModelInfo), false, 'working all along: nothing to say');
assert.equal(notePetModelFallback(hers.petModelInfo), true);
assert.equal(notePetModelFallback(hers.petModelInfo), false, 'still failing: said once');
assert.deepEqual(lines(), ['【换模型】「Gemini」现在连不上，这会儿先用「DeepSeek」回复。']);
assert.equal(notePetModelWorking(hers.petModelInfo), true);
assert.equal(notePetModelWorking(hers.petModelInfo), false);
assert.deepEqual(lines().slice(-1), ['【换模型】「Gemini」又能用了，已经换回来。']);
assert.equal(notePetModelFallback(undefined), false);
// Given another model while hers was failing: the line names the one now answering.
notePetModelFallback(hers.petModelInfo);
notePetModelWorking({ globalName: 'DeepSeek', ownName: 'Claude', petId: 'p1' });
assert.deepEqual(lines().slice(-1), ['【换模型】现在用「Claude」回复。']);

// The phone relay carries them like her replies.
const outgoing = collectQqRelayOutgoing(desktopPetChatStore.getState().messages, relay, false).map((item) => item.text);
assert.ok(outgoing.some((text) => text.includes('现在连不上')) && outgoing.some((text) => text.includes('又能用了')), 'relayed to the phone');

console.log('pet model notice smoke passed');
