import assert from 'node:assert/strict';
import { talkBlockedBy, wakeBlockedBy } from '../src/character-cognition/proactiveSpeechRules';
import { applyWakeAnswer, buildWakeInstruction, newSelfWakeState, notebookInARow, parseWakeAnswer, pickWaker, SELF_WAKE, wakesToday } from '../src/character-cognition/selfWakeRules';

const MIN = 60_000;
const now = new Date(2026, 10, 25, 15, 0).getTime();

// First wakes are staggered so they do not all wake at once.
const a = newSelfWakeState('a', now, 0);
const b = newSelfWakeState('b', now, 1);
assert.equal(a.nextWakeAt, now + 30 * MIN);
assert.equal(b.nextWakeAt - a.nextWakeAt, 7 * MIN);

// Nobody due → nobody wakes; due → the one waiting longest; a strong concern wakes her early.
assert.equal(pickWaker(now, [{ charge: 10, roleId: 'a', state: a }]), null);
const later = now + 40 * MIN;
assert.deepEqual(pickWaker(later, [{ charge: 0, roleId: 'b', state: b }, { charge: 0, roleId: 'a', state: a }]), { early: false, roleId: 'a' });
assert.deepEqual(pickWaker(now, [{ charge: 60, roleId: 'a', state: a }, { charge: 0, roleId: 'b', state: b }]), { early: true, roleId: 'a' });
const justWoke = applyWakeAnswer(a, { choice: 'quiet', nextMinutes: 120, text: '' }, now);
assert.equal(pickWaker(now + 5 * MIN, [{ charge: 90, roleId: 'a', state: justWoke }]), null, 'not woken early again within 20 min');
const capped = { ...a, nextWakeAt: now - MIN, wakes: Array.from({ length: SELF_WAKE.perDayWakes }, (_, index) => ({ at: now - index * MIN, choice: 'quiet' as const })) };
assert.equal(pickWaker(now, [{ charge: 0, roleId: 'a', state: capped }]), null, 'daily wake cap');

// Her answer.
assert.deepEqual(parseWakeAnswer('选择：说话\n内容：你还在忙吗？\n下次：45分钟', true), { choice: 'talk', nextMinutes: 45, text: '你还在忙吗？' });
assert.deepEqual(parseWakeAnswer('选择：自己的事\n内容：今天想把那本书看完。\n下次：2小时', true), { choice: 'own', nextMinutes: 120, text: '今天想把那本书看完。' });
assert.deepEqual(parseWakeAnswer('选择：不说\n内容：\n下次：5分钟', true), { choice: 'quiet', nextMinutes: SELF_WAKE.minMinutes, text: '' }, 'too soon is raised to the minimum');
assert.equal(parseWakeAnswer('选择：说话\n内容：在吗\n下次：30分钟', false).choice, 'quiet', 'may not talk now → quiet, never said');
assert.equal(parseWakeAnswer('嗯……我想想，还是不打扰了吧', true).choice, 'quiet', 'off-format → quiet, nothing said');
assert.equal(parseWakeAnswer('选择：说话\n内容：\n下次：30分钟', true).choice, 'quiet', 'talk with nothing to say → quiet');
// The words of 12-28 (the older ones above still count: a character may keep to them).
assert.deepEqual(parseWakeAnswer('选择：写本子\n内容：今天有点懒\n下次：1小时', true), { choice: 'own', nextMinutes: 60, text: '今天有点懒' });
assert.equal(parseWakeAnswer('选择：歇着\n内容：\n下次：60分钟', true, true).choice, 'quiet');
assert.equal(parseWakeAnswer('选择：说话\n内容：hi\n下次：9999', true).nextMinutes, SELF_WAKE.maxMinutes);
// 12-05: going online is her own choice at a wake, only when she may ask.
assert.deepEqual(parseWakeAnswer('选择：上网\n内容：想看看极光是怎么来的\n下次：90分钟', true, true), { choice: 'learn', nextMinutes: 90, text: '想看看极光是怎么来的' });
assert.equal(parseWakeAnswer('选择：上网\n内容：极光\n下次：90分钟', true, false).choice, 'quiet', 'not allowed now → quiet');
assert.equal(parseWakeAnswer('选择：上网\n内容：极光\n下次：90分钟', false, true).choice, 'learn', 'going online is not limited by the talk limits (12-05, user)');
{
  const offered = buildWakeInstruction({ learn: { blocked: null }, mindText: '', notebook: [], noTalkReason: null, now: Date.now(), ownSkipped: 0 });
  assert.match(offered, /想跟用户说说话，就选“说话”[\s\S]*这段时间就是你自己的[\s\S]*- 歇着[\s\S]*- 写本子[\s\S]*- 上网/u, 'talking is settled first, the rest is her own time (12-28)');
  assert.match(offered, /选择：说话 \/ 歇着 \/ 写本子 \/ 上网/u);
  const withNotes = buildWakeInstruction({ learn: { blocked: null, notes: ['上次你问他想不想让你去网上看看，他还没回'] }, mindText: '', notebook: [], noTalkReason: '你刚说过话', now: Date.now(), ownSkipped: 0 });
  assert.match(withNotes, /- 上网/u, 'still offered: she decides');
  assert.match(withNotes, /他还没回/u);
  assert.match(withNotes, /你自己看着办/u);
  assert.match(withNotes, /现在不方便找用户说话（你刚说过话）。[\s\S]*选择：歇着 \/ 写本子 \/ 上网/u, 'talk limited, going online still open');
  assert.doesNotMatch(withNotes, /说话时是对用户说的话/u);
  assert.doesNotMatch(buildWakeInstruction({ learn: { blocked: '额度用完', daysSince: 5, seen: ['极光'] }, mindText: '', notebook: [], noTalkReason: null, now: Date.now(), ownSkipped: 0 }), /上网|没去网上|极光/u, 'money spent: not offered, not mentioned');
  const seen = buildWakeInstruction({ learn: { blocked: null, daysSince: 3, seen: ['极光怎么来的', '猫的胡子'] }, mindText: '', notebook: [], notebookInARow: 5, noTalkReason: null, now: Date.now(), ownSkipped: 0 });
  assert.match(seen, /最近去看过：极光怎么来的、猫的胡子。看过的就翻篇了/u);
  assert.match(seen, /3 天没去网上看新东西/u);
  assert.match(seen, /最近 5 次醒来都在写小本子/u);
  const woke = (...choices: ('own' | 'quiet' | 'talk')[]) => ({ wakes: choices.map((choice, index) => ({ at: index, choice })) });
  assert.deepEqual([notebookInARow(woke()), notebookInARow(woke('own', 'own')), notebookInARow(woke('own', 'talk', 'own', 'own', 'own')), notebookInARow(woke('own', 'quiet'))], [0, 2, 3, 0]);
  assert.doesNotMatch(buildWakeInstruction({ mindText: '', notebook: [], noTalkReason: null, now: Date.now(), ownSkipped: 0 }), /上网/u, 'plugin off: not offered');
  assert.equal(applyWakeAnswer(newSelfWakeState('a', 0), { choice: 'learn', nextMinutes: 60, text: 'x' }, 1000).ownSkipped, 0, 'going to look counts as her own thing');
}

// Own life: skipped count, notebook, reminder after 3.
let state = a;
for (let i = 0; i < 3; i += 1) state = applyWakeAnswer(state, { choice: 'quiet', nextMinutes: 60, text: '' }, now + i * MIN);
assert.equal(state.ownSkipped, 3);
assert.match(buildWakeInstruction({ mindText: '', notebook: [], now, noTalkReason: null, ownSkipped: state.ownSkipped }), /好几次没顾上自己的事/u);
state = applyWakeAnswer(state, { choice: 'own', nextMinutes: 90, text: '把房间收拾了一下' }, now + 5 * MIN);
assert.equal(state.ownSkipped, 0);
assert.equal(state.notebook.at(-1)?.text, '把房间收拾了一下');
assert.equal(state.nextWakeAt, now + 5 * MIN + 90 * MIN);
assert.equal(wakesToday(state, now + 6 * MIN), 4);
const instruction = buildWakeInstruction({ earlyBecause: '他明天的开会', mindText: '（心里）', notebook: state.notebook, now, noTalkReason: '你刚说过话（10 分钟内不主动打扰）', ownSkipped: 0 });
assert.match(instruction, /歇着：什么都不做。这很正常/u);
assert.match(instruction, /选择：歇着 \/ 写本子\n/u, 'no talking, no going online: the two that are left');
assert.match(instruction, /把房间收拾了一下/u);
assert.match(instruction, /提前醒/u);

// The split limits: wake floors vs talk limits, and her own 1/h.
assert.equal(wakeBlockedBy({ chatBusy: false, enabled: true, idleMs: 0, quietHours: false }), null);
assert.match(wakeBlockedBy({ chatBusy: false, enabled: true, idleMs: 11 * MIN, quietHours: false }) ?? '', /不在电脑前/u);
const log = [{ at: now - 30 * MIN, concernText: 'x', kind: 'self-wake' as const, name: 'A', roleId: 'a' }];
assert.match(talkBlockedBy({ justCameBack: false, lastUserMessageAt: null, log, now, roleId: 'a' }) ?? '', /这一小时已经主动说过/u);
assert.equal(talkBlockedBy({ justCameBack: false, lastUserMessageAt: null, log, now, roleId: 'b' }), null);
assert.match(talkBlockedBy({ justCameBack: false, lastUserMessageAt: now - 3 * MIN, log: [], now }) ?? '', /刚说过话/u);
console.log('self wake smoke ok');
