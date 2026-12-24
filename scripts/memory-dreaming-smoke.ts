import assert from 'node:assert/strict';
import { normalizeCharacterMemoryState, type CharacterMemoryItem, type CharacterMemoryState } from '../src/character-memory/characterMemoryTypes';
import {
  applyMemoryDreamOperations,
  buildMemoryDreamPrompt,
  chunkDreamMessages,
  DREAM_CHUNK_MESSAGES,
  DREAM_MAX_CHUNKS,
  emptyDreamReport,
  isMemoryDreamDue,
  parseMemoryDreamOperations,
  quoteFoundInUserWords,
  selectDreamMessages,
} from '../src/character-memory/memoryDreaming';
import type { ChatMessage } from '../src/types';

const day = Date.UTC(2026, 11, 14, 2);
const item = (id: string, text: string, extra: Partial<CharacterMemoryItem> = {}): CharacterMemoryItem => ({
  createdAt: day - 86_400_000, id, kind: 'profile', source: 'auto', text, updatedAt: day - 86_400_000, ...extra,
});
const items = [
  item('a', '用户在减肥'),
  item('b', '用户喜欢猫'),
  item('c', '用户养了一只猫'),
  item('m', '用户对芒果过敏', { source: 'manual' }),
  item('p', '用户的生日是3月5日', { pinned: true }),
];
const userTexts = ['我最近不减肥了，吃得开心最重要', '对了你以后叫我夜航船吧', '其实我不对芒果过敏，是对菠萝'];

// Quotes must be the user's own words.
assert.equal(quoteFoundInUserWords('不减肥了', userTexts), true);
assert.equal(quoteFoundInUserWords('不 减肥了！', userTexts), true, 'spacing and punctuation do not matter');
assert.equal(quoteFoundInUserWords('我不想减肥', userTexts), false, 'reworded is not a quote');
assert.equal(quoteFoundInUserWords('了', userTexts), false, 'too short to prove anything');
assert.equal(quoteFoundInUserWords(undefined, userTexts), false);

const output = JSON.stringify({
  add: [
    { kind: 'profile', quote: '叫我夜航船', text: '用户让我叫他夜航船' },
    { kind: 'profile', quote: '我住在北京', text: '用户住在北京' }, // not in the chat: dropped
    { kind: 'profile', quote: '猫', text: '用户喜欢猫' }, // already known: dropped
  ],
  fix: [
    { id: 'a', quote: '不减肥了', text: '用户不减肥了' },
    { id: 'm', quote: '不对芒果过敏', text: '用户对菠萝过敏' }, // user's own line: never changed
    { id: 'zz', quote: '不减肥了', text: '不存在' },
  ],
  merge: [
    { ids: ['b', 'c'], text: '用户喜欢猫，还养了一只' },
    { ids: ['p', 'b'], text: '不该合' }, // pinned, and b is already used
  ],
  unsure: ['用户说不是对芒果过敏，是对菠萝，和你写的那条对不上', 42],
});
const operations = parseMemoryDreamOperations(output, items, userTexts);
assert.ok(operations);
assert.deepEqual(operations!.add.map((entry) => entry.text), ['用户让我叫他夜航船']);
assert.deepEqual(operations!.fix, [{ id: 'a', text: '用户不减肥了' }]);
assert.deepEqual(operations!.merge, [{ ids: ['b', 'c'], text: '用户喜欢猫，还养了一只' }]);
assert.equal(operations!.unsure.length, 1);
assert.equal(parseMemoryDreamOperations('not json', items, userTexts), null);

// A fix and a merge on the same line: the merge wins, the fix is dropped.
const overlap = parseMemoryDreamOperations(JSON.stringify({
  fix: [{ id: 'b', quote: '不减肥了', text: 'x' }],
  merge: [{ ids: ['b', 'c'], text: '猫' }],
}), items, userTexts);
assert.deepEqual(overlap!.fix, []);

// Applying: the report says what changed, locked lines stay, the old list is kept for 恢复.
const state: CharacterMemoryState = { ...normalizeCharacterMemoryState({}), items };
const report = emptyDreamReport(day, day - 1000, day, 3);
const next = applyMemoryDreamOperations(state, operations!, report, state.items, day);
const texts = next.items.map((entry) => entry.text);
assert.ok(texts.includes('用户不减肥了'));
assert.ok(texts.includes('用户喜欢猫，还养了一只'));
assert.ok(!texts.includes('用户养了一只猫'), 'the merged duplicate is folded in');
assert.ok(texts.includes('用户对芒果过敏') && texts.includes('用户的生日是3月5日'), 'locked lines kept as they were');
assert.ok(texts.includes('用户让我叫他夜航船'));
assert.equal(next.items.length, 5);
assert.deepEqual(next.itemsBackup?.items, items);
assert.deepEqual(report.fixed, [{ after: '用户不减肥了', before: '用户在减肥' }]);
assert.deepEqual(report.added, ['用户让我叫他夜航船']);
assert.equal(report.merged[0].from.length, 2);
assert.equal(report.unsure.length, 1);
// Nothing to do: the state is returned as it was.
assert.equal(applyMemoryDreamOperations(state, { add: [], fix: [], merge: [], unsure: [] }, emptyDreamReport(day, 0, 0, 0), items, day), state);

// The dream state survives saving and loading.
const saved = normalizeCharacterMemoryState(JSON.parse(JSON.stringify({ ...next, dream: { coveredUntil: day, lastAt: day, reports: [report], requestedAt: 5 } })));
assert.equal(saved.dream?.reports[0].fixed[0].after, '用户不减肥了');
assert.equal(saved.dream?.requestedAt, 5);
assert.equal(normalizeCharacterMemoryState({ items: [] }).dream, undefined);

// Which messages: only new main-chat lines, oldest first, one run's worth at most.
const message = (index: number, role: 'user' | 'pet' = 'user'): ChatMessage => ({
  createdAt: day + index * 1000, id: `m${index}`, role, text: `第${index}句话`,
} as ChatMessage);
const history = Array.from({ length: DREAM_CHUNK_MESSAGES * DREAM_MAX_CHUNKS + 30 }, (_, index) => message(index, index % 2 ? 'pet' : 'user'));
const selected = selectDreamMessages([...history].reverse(), day + 9_000);
assert.equal(selected[0].createdAt, day + 10_000);
assert.equal(selected.length, DREAM_CHUNK_MESSAGES * DREAM_MAX_CHUNKS);
assert.equal(chunkDreamMessages(selected).length, DREAM_MAX_CHUNKS);

// The prompt marks locked lines and carries the whole chunk.
const prompt = buildMemoryDreamPrompt({ items, messages: selected.slice(0, 4), now: day, roleName: '小玲' });
const payload = JSON.parse(prompt.payload);
assert.equal(payload.dialogue.length, 4);
assert.equal(payload.memories.find((entry: { id: string }) => entry.id === 'm').locked, true);
assert.equal(payload.memories.find((entry: { id: string }) => entry.id === 'a').locked, undefined);
assert.match(prompt.systemInstruction, /quote/u);

// When: once a calendar day, idle, enough new chat; the memory page's button skips the wait.
const morning = new Date(2026, 11, 14, 9).getTime();
const lastNight = new Date(2026, 11, 13, 23).getTime();
assert.equal(isMemoryDreamDue({ dream: undefined, idle: true, newMessages: 10, now: morning }), 'daily');
assert.equal(isMemoryDreamDue({ dream: undefined, idle: false, newMessages: 10, now: morning }), null);
assert.equal(isMemoryDreamDue({ dream: undefined, idle: true, newMessages: 3, now: morning }), null);
assert.equal(isMemoryDreamDue({ dream: { coveredUntil: 0, lastAt: lastNight, reports: [] }, idle: true, newMessages: 10, now: morning }), 'daily');
assert.equal(isMemoryDreamDue({ dream: { coveredUntil: 0, lastAt: morning - 3_600_000, reports: [] }, idle: true, newMessages: 10, now: morning }), null);
assert.equal(isMemoryDreamDue({ dream: { coveredUntil: 0, lastAt: morning - 3_600_000, reports: [], requestedAt: morning }, idle: false, newMessages: 2, now: morning }), 'requested');
assert.equal(isMemoryDreamDue({ dream: { coveredUntil: 0, lastAt: morning - 3_600_000, reports: [], requestedAt: morning }, idle: false, newMessages: 0, now: morning }), 'requested-nothing-new');

console.log('memory-dreaming smoke passed');
