// 12-28 (user): "角色惦记的话题 她会一直反复连续的回复给我". What a character says on her own counts as said;
// once said it rests a day, said twice without an answer she lets it go, and it does not come back in
// other words. The user bringing it up themselves opens it again.
import { strict as assert } from 'node:assert';
import type { CharacterCognition, CognitionConcern } from '../src/character-cognition/characterCognitionTypes';

const data = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  clear: () => data.clear(), getItem: (key: string) => data.get(key) ?? null, key: () => null, length: 0,
  removeItem: (key: string) => { data.delete(key); }, setItem: (key: string, value: string) => { data.set(key, value); },
};
const raising = await import('../src/character-cognition/concernRaising');
const { applyTurnToCognition, describeCognitionForReply } = await import('../src/character-cognition/characterCognitionRules');
const { applyCognitionUpdate } = await import('../src/character-cognition/characterCognitionModel');
const { spendConcern, strongestConcern } = await import('../src/character-cognition/proactiveSpeechRules');
const { isOwnLine, watchOwnLines } = await import('../src/character-cognition/ownLines');
const { desktopPetChatStore } = await import('../src/chatStore');

let checks = 0;
const check = (actual: unknown, expected: unknown, label: string) => { assert.deepEqual(actual, expected, label); checks += 1; };
const HOUR = 3_600_000;
const t0 = new Date(2026, 11, 24, 12, 0).getTime();
const concern = (id: string, text: string, keywords: string[], charge = 80): CognitionConcern => ({ about: 'user', charge, chargedAt: t0, createdAt: t0, id, keywords, text });
const cough = concern('cough', '他这几天一直咳嗽，还没去医院看看，放心不下', ['咳嗽', '医院']);
const trip = concern('trip', '说好周末一起去看灯会，不知道票买了没有', ['灯会', '买票'], 40);
const mind = (concerns = [cough, trip]): CharacterCognition => ({ baseline: { defaultMood: '平静', neverNegativeTowardUser: true, rules: [] }, concerns, initializedAt: t0, mood: { intensity: 0.4, label: '担心' }, roleId: 'a', toward: null, updatedAt: t0 });
const hers = (state: CharacterCognition, herText: string, at: number, userText?: string) => applyTurnToCognition(state, { herText, ...(userText ? { userText } : {}) }, at);

// What a line is about: two everyday words, or wording close to it; one common word in a long line is not.
check(raising.lineIsAbout(cough, '还咳嗽吗？'), true, 'a short line with one of its words');
check(raising.lineIsAbout(cough, '今天去医院了吗，咳嗽有没有好一点'), true, 'two of its words');
check(raising.lineIsAbout(cough, `今天路过一家医院门口，看见有人在卖糖葫芦，红红的一串特别好看，就想着下次带你去尝尝，再顺便逛逛旁边那条老街，听说晚上灯很漂亮${'，还有好多小吃'.repeat(3)}`), false, 'one common word in passing');
check(raising.lineIsAbout(cough, '我还是放心不下，这几天一直没好，去看看吧'), true, 'none of its words, but its wording');

// Said on her own (a wake, a greeting): it rests for a day, for whatever way of speaking up.
let state = hers(mind(), '你这几天还咳嗽吗？去医院看看吧。', t0 + HOUR);
check([state.concerns[0].tries, raising.isConcernResting(state.concerns[0], t0 + 20 * HOUR), raising.isConcernResting(state.concerns[0], t0 + 26 * HOUR)], [1, true, false], 'said once: one try, a day of rest');
check(strongestConcern(state, t0 + 5 * HOUR)?.concern.id, 'trip', 'the next wake is not about it');
check(describeCognitionForReply(state, t0 + 5 * HOUR).includes('咳嗽'), false, 'nor does a reply see it, three hours on');
const letBe = (userText: string, herLastLine = '好，你先忙。') => raising.describeLetBe(state, t0 + 5 * HOUR, { herLastLine, userText });
check(/他这几天一直咳嗽[^]*不要提/u.test(letBe('中午吃了碗牛肉面')), true, 'something else is talked about: told which one to leave');
check([letBe('我还是咳嗽'), letBe('好多了', '你还咳嗽吗？')], ['', ''], 'the user talks about it, or answers what she just asked: she may');
check(raising.describeLetBe(mind(), t0, { herLastLine: '', userText: '早' }), '', 'nothing raised: nothing said');
check(/主动跟用户说过：他这几天一直咳嗽/u.test(raising.describeUnanswered(state, t0 + 5 * HOUR)), true, 'when she speaks first it is named: her own line is still in the chat above');
check(raising.describeUnanswered(mind(), t0), '', 'nothing said, nothing to add');
// Again within the same talk is not a second try.
check(hers(state, '咳嗽要多喝水', t0 + HOUR + 60_000).concerns[0].tries, 1, 'the same conversation');

// A second try without an answer: off her mind.
const twice = hers(state, '咳嗽好些了吗，记得去医院', t0 + 27 * HOUR);
check([twice.concerns.map((item) => item.id), twice.letGo?.length], [['trip'], 1], 'let go');
// The model writing it down again, in other words, does not bring it back…
const rewritten = JSON.stringify({ concerns: [{ boost: 60, id: null, keywords: ['咳嗽', '看医生'], text: '他咳嗽一直没好，也不肯去医院看看，放心不下' }] });
check(applyCognitionUpdate(twice, rewritten, t0 + 28 * HOUR)?.concerns.map((item) => item.id), ['trip'], 'not as a "new" concern');
check(applyCognitionUpdate(state, rewritten, t0 + 2 * HOUR)?.concerns.length, 2, 'nor next to the one that rests');
check(applyCognitionUpdate(twice, rewritten, t0 + 27 * HOUR + 8 * 24 * HOUR)?.concerns.length, 1, 'after a week it may be on her mind again (the trip has faded)');
// …unless the user talks about it.
check(applyCognitionUpdate(twice, rewritten, t0 + 28 * HOUR, '我咳嗽又厉害了，明天去医院')?.concerns.length, 2, 'the user brought it up');
const reopened = applyTurnToCognition(twice, { userText: '我咳嗽又厉害了' }, t0 + 28 * HOUR);
check(reopened.letGo?.length, 0, 'open again');
// Another matter is not held back.
check(applyCognitionUpdate(twice, JSON.stringify({ concerns: [{ boost: 40, id: null, keywords: ['开会', '简历'], text: '他下周有个开会，想知道准备得怎么样了' }] }), t0 + 28 * HOUR)?.concerns.length, 2, 'something new is something new');

// The user answering: no lonely try, and only then may an update make it stronger.
const answered = hers(mind(), '那去医院看看咳嗽？', t0 + HOUR, '我咳嗽还没好');
check(answered.concerns[0].tries, 0, 'the two of them talk about it');
const pushed = (said: string) => applyCognitionUpdate(state, JSON.stringify({ concerns: [{ boost: 60, id: 'cough', text: cough.text }] }), t0 + 26 * HOUR, said)!.concerns.find((item) => item.id === 'cough')!.charge;
check([pushed('今天天气不错') < 5, pushed('咳嗽好多了，医院说没事') > 25], [true, true], 'old news is not pushed up by every chat');

// In front of her twice and not used: the short rest, no try.
let shown = hers(mind(), '今天好热', t0, '是啊');
shown = hers(shown, '要喝水哦', t0 + 60_000, '好');
check([shown.concerns[0].tries ?? 0, raising.isConcernResting(shown.concerns[0], t0 + 2 * HOUR), raising.isConcernResting(shown.concerns[0], t0 + 4 * HOUR)], [0, true, false], 'three hours, as before');
// States saved before this keep their old rest.
check(raising.isConcernResting({ ...cough, mentionedAt: t0 }, t0 + 2 * HOUR), true, 'an older state');

// Spoken because of it and seen in the chat a moment before: counted once.
const seenFirst = hers(mind(), '你咳嗽去医院了吗？', t0 + HOUR);
const spent = spendConcern(seenFirst, 'cough', t0 + HOUR + 20);
check([spent.concerns[0].tries, spent.concerns[0].charge], [1, seenFirst.concerns[0].charge], 'one line, one try');

// Every way of speaking up is seen where it lands.
const line = (id: string, over = {}) => ({ chatMode: 'single' as const, createdAt: Date.now(), id, petId: 'a', petName: '甲', role: 'model' as const, text: '你还咳嗽吗？', ...over });
check([isOwnLine(line('proactive-a-1'), Date.now()), isOwnLine(line('81a0cdec-aaaa'), Date.now()), isOwnLine(line('web-learning-a-2'), Date.now()), isOwnLine(line('handoff-a-3'), Date.now())], [true, true, true, true], 'a wake, a greeting, back from the web, taking over');
check([isOwnLine(line('model-a-1'), Date.now()), isOwnLine(line('approval-ask-a'), Date.now()), isOwnLine(line('x', { role: 'user' as const }), Date.now()), isOwnLine(line('x', { createdAt: Date.now() - HOUR }), Date.now()), isOwnLine(line('x', { chatMode: 'group' as const }), Date.now())], [false, false, false, false, false], 'not her replies, questions, the user, the loaded history, the group');
const heard: string[] = [];
const stop = watchOwnLines((petId, text) => heard.push(`${petId}:${text}`));
desktopPetChatStore.addMessage(line('model-a-9', { text: '回复' }));
desktopPetChatStore.addMessage(line('greeting-1', { text: '早呀' }));
desktopPetChatStore.addMessage(line('proactive-a-7', { text: '醒了' }));
stop();
check(heard, ['a:早呀', 'a:醒了'], 'each once, replies left out');

console.log(`concern raising smoke ok: ${checks} checks`);
