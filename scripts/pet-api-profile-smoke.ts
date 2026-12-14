// A character's own chat model (12-08): her words use her saved profile; others stay global.
import assert from 'node:assert/strict';
import { normalizePetApiProfiles, petApiProfileId, profileKeyReference, setPetApiProfile, settingsForPet } from '../src/settings/apiProfiles';
import type { PetConfig } from '../src/types';

type Settings = PetConfig['settings'];
const base = {
  apiProfiles: [
    { apiKey: profileKeyReference('api-ds'), customApiUrl: 'https://ds.example/v1', customModelName: 'deepseek-chat', geminiApiUrl: '', id: 'api-ds', llmModel: '', llmProvider: 'openai', name: 'DeepSeek', savedAt: 1 },
    { apiKey: profileKeyReference('api-gm'), customApiUrl: '', customModelName: '', geminiApiUrl: 'https://gm.example', id: 'api-gm', llmModel: 'gemini-x', llmProvider: 'gemini', name: 'Gemini', savedAt: 2 },
  ],
  customApiKey: 'desktop-pet-credential:global',
  customApiUrl: 'https://global.example/v1',
  customModelName: 'global-model',
  llmProvider: 'openai',
  memoryDepth: 20,
} as unknown as Settings;

// Nobody chose: everyone uses the global model (the very same object).
assert.equal(settingsForPet(base, 'p1'), base);
assert.equal(settingsForPet(base, null), base);

// 小玲 chooses DeepSeek: her settings point at it, with the profile's own key reference.
const chosen = { ...base, ...setPetApiProfile(base, 'p1', 'api-ds') } as Settings;
assert.equal(petApiProfileId(chosen, 'p1'), 'api-ds');
const hers = settingsForPet(chosen, 'p1');
assert.deepEqual([hers.customApiUrl, hers.customModelName, hers.customApiKey, hers.memoryDepth], ['https://ds.example/v1', 'deepseek-chat', profileKeyReference('api-ds'), 20]);
assert.equal(settingsForPet(chosen, 'p2').customModelName, 'global-model', 'the others stay global');
// Her model unreachable: the global one is carried along to fall back to (not nested, not on the others).
assert.equal(hers.petModelFallback?.customModelName, 'global-model');
assert.equal(hers.petModelFallback?.petModelFallback, undefined);
assert.equal(settingsForPet(chosen, 'p2').petModelFallback, undefined);
assert.equal(chosen.customModelName, 'global-model', 'the global settings are not changed');

// A Gemini profile switches the provider for her alone.
const gemini = settingsForPet({ ...chosen, ...setPetApiProfile(chosen, 'p2', 'api-gm') } as Settings, 'p2');
assert.deepEqual([gemini.llmProvider, gemini.llmModel, gemini.geminiApiUrl], ['gemini', 'gemini-x', 'https://gm.example']);

// A profile removed later: back to global. Clearing the choice: back to global.
assert.equal(settingsForPet({ ...chosen, apiProfiles: [] } as unknown as Settings, 'p1').customModelName, 'global-model');
const cleared = { ...chosen, ...setPetApiProfile(chosen, 'p1', null) } as Settings;
assert.equal(petApiProfileId(cleared, 'p1'), null);

// Saved and loaded: junk dropped.
assert.deepEqual(normalizePetApiProfiles({ p1: 'api-ds', p2: '', '': 'x', p3: 5 }), { p1: 'api-ds' });
assert.deepEqual(normalizePetApiProfiles(['x']), {});

console.log('pet api profile smoke passed');
