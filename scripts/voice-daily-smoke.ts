// 12-22, user: she never greets on the first opening of the day, the bubble shows yesterday's line,
// her voice stops short or comes late, calling her takes seven tries, too many confirmations.
import assert from 'node:assert/strict';
const store = new Map<string, string>();
const storage = { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => { store.delete(k); }, setItem: (k: string, v: string) => { store.set(k, v); } };
Object.assign(globalThis, { localStorage: storage, window: Object.assign((globalThis as { window?: object }).window ?? {}, { localStorage: storage }) });
const { greetingDay, planStartupGreeting, REOPEN_QUIET_MS, saveGreetingDay, readLastGreetingDay } = await import('../src/life-companion/startupGreetingPlan');
const { createStartupGreetingPrompt, parseStartupGreetingAnswer } = await import('../src/life-companion/startupGreetingLlm');
const { bubbleTimeLeft, noteFreshLine, noteRestoredLines } = await import('../src/components/pet/petBubbleFreshness');
const { matchWakePhrase } = await import('../src/voice/voiceWakeMatcher');
const { matchVoiceWakeTarget } = await import('../src/voice/voiceWakeTargets');
const { createLatestOnlyQueue } = await import('../src/voice/latestOnlyQueue');
const { plainlyAsksForPower, POWER_CAPABILITIES } = await import('../src/platform-capabilities/powerCapabilities');
const { isCommandApprovedToday, noteCommandApprovedToday, revokeDailyApproval } = await import('../src/agent/approval/dailyApproval');

// --- greeting
const morning = new Date(2026, 11, 22, 9, 0).getTime();
const night = new Date(2026, 11, 22, 2, 30).getTime();
assert.equal(greetingDay(night), '2026-12-21', '2:30 at night is still the evening before');
const chat = [
  { chatMode: 'single', createdAt: night - 5000, petId: 'b', role: 'user', text: '晚安' },
  { chatMode: 'single', createdAt: night, petId: 'b', role: 'model', text: '晚安呀' },
] as never[];
const base = { lastDay: '2026-12-21', messages: chat, petIds: ['a', 'b', 'c'], selectedPetId: 'a' };
assert.deepEqual(planStartupGreeting({ ...base, now: morning }), { firstToday: true, main: 'b', others: ['a', 'c'] }, 'an old chat does not keep her quiet; the one last talked with greets');
assert.deepEqual(planStartupGreeting({ ...base, now: night + 60_000 }), { firstToday: false, main: null, others: [] }, 'a restart right after talking: quiet');
assert.deepEqual(planStartupGreeting({ ...base, lastDay: '2026-12-22', now: morning }), { firstToday: false, main: 'b', others: [] }, 'opened again later that day: only her, by her own wish');
assert.equal(planStartupGreeting({ ...base, messages: [], now: morning }).main, 'a');
assert.ok(REOPEN_QUIET_MS > 0);
saveGreetingDay(morning); assert.equal(readLastGreetingDay(), '2026-12-22');
const persona = { name: '小玲' } as never;
assert.match(createStartupGreetingPrompt(persona, '', true), /今天第一次见面/u);
assert.doesNotMatch(createStartupGreetingPrompt(persona, '', true), /不说/u);
assert.match(createStartupGreetingPrompt(persona, ''), /选择：说话 \/ 不说/u);
assert.equal(parseStartupGreetingAnswer('早呀，睡得好吗？'), '早呀，睡得好吗？');

// --- bubble
noteRestoredLines(['昨天最后一句']);
assert.equal(bubbleTimeLeft('昨天最后一句', 20_000, 1000), 0, 'loaded with the history: not shown');
assert.equal(bubbleTimeLeft('刚说的', 20_000, 1000), 20_000);
assert.equal(bubbleTimeLeft('刚说的', 20_000, 6000), 15_000, 'mounted again: only the rest of its time');
assert.equal(bubbleTimeLeft('刚说的', 20_000, 40_000), 0);
noteFreshLine('昨天最后一句');
assert.equal(bubbleTimeLeft('昨天最后一句', 20_000, 50_000), 20_000, 'the same words said again are new');

// --- calling her
const hears = (text: string, phrase = '小玲') => Boolean(matchWakePhrase(text, [phrase]));
assert.ok(hears('晓玲')); assert.ok(hears('小灵，你在吗'));
assert.ok(hears('小林'), 'one blurred sound in a short call'); assert.ok(hears('小零')); assert.ok(hears('嗯，晓灵'));
assert.ok(!hears('今天'), 'other short words'); assert.ok(!hears('天气')); assert.ok(!hears('谢谢'));
assert.ok(!hears('我觉得这个小镇的画面真的很好看'), 'inside a sentence only the exact name');
assert.ok(!hears('小路的问题我们明天再说吧'));

assert.ok(!hears('阿家', '阿吉'), 'a different syllable is not a near one');
assert.equal(matchVoiceWakeTarget('高兰', [{ petId: 'x', phrase: '高年' }, { petId: 'y', phrase: '高然' }, { petId: 'z', phrase: '高兰' }], 'x')?.petId, 'z', 'heard right wins over sounds-like');

assert.ok(hears('小头，小头。', '小桃'), 'what a real recording came back as');
assert.ok(!hears('小丑', '小桃')); assert.ok(hears('小头，在吗', '小桃'));
assert.ok(!hears('抓小偷', '小桃'), 'TV talk'); assert.ok(!hears('小偷跑了', '小桃')); assert.ok(!hears('小头目来了', '小桃'));
assert.equal(matchVoiceWakeTarget('小头，小头。', [{ petId: 'x', phrase: '小桃' }], 'x')?.remainder, '', 'called twice is still only a call');
assert.equal(matchVoiceWakeTarget('小桃，在吗', [{ petId: 'x', phrase: '小桃' }], 'x')?.remainder, '在吗');

// --- a slow recognizer never builds a queue
{
  const seen: number[] = []; let dropped = 0; const gates: Array<() => void> = [];
  const queue = createLatestOnlyQueue<number>((item) => new Promise((resolve) => { seen.push(item); gates.push(resolve); }), (n) => { dropped += n; });
  for (let i = 1; i <= 50; i += 1) queue.push(i);
  gates.shift()!(); await new Promise((r) => setTimeout(r, 0)); gates.shift()!(); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen, [1, 50], 'the newest one is next'); assert.equal(dropped, 48);
  queue.push(51); await new Promise((r) => setTimeout(r, 0)); assert.equal(seen.at(-1), 51);
}

// --- confirmations
for (const text of ['关机', '帮我关机', '帮我把电脑关了', '关电脑吧', '10分钟后关机', '帮我半小时后关机', '现在关机。', '关掉电脑']) assert.ok(plainlyAsksForPower(text, 'shutdown'), text);
for (const text of ['别关机', '不要关机', '关机之后会怎样', '你会关机吗', '电脑老是自动关机', '下载完再关机', '关了', '关机还是重启', '重启', '']) assert.ok(!plainlyAsksForPower(text, 'shutdown'), text);
assert.ok(plainlyAsksForPower('重启一下电脑', 'restart')); assert.ok(!plainlyAsksForPower('关机', 'restart'), 'the action must be the one asked for');
const power = POWER_CAPABILITIES[0];
assert.equal(power.confirmWhen!({ action: 'shutdown' }, '帮我关机'), false);
assert.equal(power.confirmWhen!({ action: 'shutdown' }, '我去睡啦'), true, 'her own idea: asked');
assert.equal(power.confirmWhen!({ action: 'shutdown' }), true);
assert.equal(power.confirmWhen!({ action: 'shutdown', ignore_unsaved: true }, '帮我关机'), true, 'unsaved documents: asked');
const long = `x ${'a'.repeat(300)}`;
noteCommandApprovedToday(JSON.stringify([long, '', ''])); assert.ok(isCommandApprovedToday(JSON.stringify([long, '', ''])));
assert.ok(!isCommandApprovedToday(JSON.stringify([`${long}b`, '', ''])), 'a command that only looks the same on the card is asked about');
revokeDailyApproval(); assert.ok(!isCommandApprovedToday(JSON.stringify([long, '', ''])), 'any no ends it');
console.log('voice-daily-smoke: ok');
