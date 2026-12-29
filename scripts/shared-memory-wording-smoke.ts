// 12-28 (user): the characters recited the one who had noted a shared memory instead of answering as
// themselves; and 60 characters lose the details, 300 are fine. Facts with every detail are kept, the
// voice is not, and nothing on the way cuts one short.
import { strict as assert } from 'node:assert';
import { SHARED_MEMORY_MAX_LENGTH, normalizeCharacterMemoryItems } from '../src/character-memory/characterMemoryTypes';
import { SHARED_MEMORY_READING_RULE, buildPlainFactsPrompt, needsPlainWording, parsePlainFacts, toPlainFacts } from '../src/character-memory/sharedMemoryWording';
import { addSharedUserMemoryItem, buildSharedUserMemoryExtractionPrompt, listSharedUserMemory, migrateAgentMemoryLines, parseSharedUserMemoryExtraction, updateSharedUserMemoryItem } from '../src/character-memory/sharedUserMemory';
import { normalizeNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalTypes';
import type { PetConfig } from '../src/types';

let checks = 0;
const check = (actual: unknown, expected: unknown, label: string) => { assert.deepEqual(actual, expected, label); checks += 1; };

// When a note has a voice in it.
check(['用户对芒果过敏', '用户喝咖啡会心慌，约好下午三点以后不喝，改喝绿茶'].map(needsPlainWording), [false, false], 'plain facts are left as they are');
check(['他说喝咖啡会心慌呢～', '（摸摸头）用户怕黑', '用户怕黑，我会一直陪着', '用户怕黑……', '字'.repeat(301)].map(needsPlainWording), [true, true, true, true, true], 'a tone, a gesture, her "我", trailing off, too long');
check(needsPlainWording(`用户${'写得很细的事实'.repeat(40)}`.slice(0, 300)), false, 'long but plain: no need to touch it');
const prompt = buildPlainFactsPrompt('note', '甲');
assert.match(prompt.systemInstruction, /全部事实和细节[^\n]+细节不要省/u); assert.match(prompt.systemInstruction, /最多 300 字/u); checks += 2;
check(parsePlainFacts('好的 {"facts":["用户喝咖啡会心慌，下午三点以后不喝","  ","用户 怕黑"]}'), ['用户喝咖啡会心慌，下午三点以后不喝', '用户 怕黑'], 'read');
check([parsePlainFacts('nope'), parsePlainFacts('{"facts":"x"}')], [[], []], 'nothing usable');
check(await toPlainFacts('用户对芒果过敏', { roleName: '甲', settings: {} as never }), ['用户对芒果过敏'], 'a plain one needs no model');

// 300 characters survive every step: noted, proposed, saved, edited, loaded, and the model's own answer.
const long = `用户${'把细节都说清楚了，'.repeat(40)}`.slice(0, SHARED_MEMORY_MAX_LENGTH);
const proposal = (scope?: string) => normalizeNeuralMemoryProposals([{ content: long, id: 'p', roleId: 'a', type: 'experience', ...(scope ? { scope } : {}) }])[0].content.length;
check([proposal('shared'), proposal()], [300, 160], 'a shared proposal keeps 300; one of her own stays as short as before');
let config = addSharedUserMemoryItem({ settings: {} } as PetConfig, { text: long }, 1);
check(listSharedUserMemory(config)[0].text.length, 300, 'saved');
config = updateSharedUserMemoryItem(config, listSharedUserMemory(config)[0].id, `${long.slice(0, 299)}改`);
check(listSharedUserMemory(config)[0].text.length, 300, 'edited');
check(migrateAgentMemoryLines({ globalKnowledgeBase: '', sharedUserMemory: listSharedUserMemory(config) }).sharedUserMemory[0].text.length, 300, 'loaded at the next start');
check(normalizeCharacterMemoryItems([{ id: 'x', text: long }])[0].text.length, 200, 'her own memories: as before');
check(parseSharedUserMemoryExtraction(JSON.stringify({ memories: [{ kind: 'preference', text: long }] }), [])[0].text.length, 300, 'taken from the chat');
assert.match(buildSharedUserMemoryExtractionPrompt({ known: [], messages: [], roleName: '甲' }).systemInstruction, /细节（原因、时间、数字、做法、例外）都留着[^。]+最多 300 字/u); checks += 1;

assert.match(SHARED_MEMORY_READING_RULE, /按你的性格来/u); checks += 1;
console.log(`shared memory wording smoke ok: ${checks} checks`);
