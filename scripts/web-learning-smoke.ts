// Online learning (11-20): asks first, ¥3 a day for all characters, plans and results parsed,
// diary kept and deletable (exact entry confirmed), the capabilities registered.
import assert from 'node:assert/strict';

const memory = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  removeItem: (key: string) => { memory.delete(key); },
  setItem: (key: string, value: string) => { memory.set(key, value); },
};
// The plugin switches read window.localStorage.
(globalThis as { window?: unknown }).window ??= globalThis;

const rules = await import('../src/web-learning/webLearningRules');
const { webLearningStore } = await import('../src/web-learning/webLearningStore');
const { BUILTIN_PLATFORM_CAPABILITIES } = await import('../src/platform-capabilities/builtinPlatformCapabilities');
const { listPlatformCapabilities } = await import('../src/platform-capabilities/platformCapabilityRegistry');

let checks = 0;
const check = (condition: boolean, label: string) => { assert.ok(condition, label); checks += 1; };
void BUILTIN_PLATFORM_CAPABILITIES;

// Cost: usage counted on the high side; cached input cheaper; no usage → from text length.
const usage = rules.readUsage({ completion_tokens: 1000, prompt_cache_hit_tokens: 500, prompt_tokens: 2000 });
check(usage.promptTokens === 2000 && usage.cachedTokens === 500 && usage.completionTokens === 1000, 'usage read (DeepSeek cache field)');
check(Math.abs(rules.costOfUsage(usage) - (1500 * 4 + 500 * 1 + 1000 * 16) / 1e6) < 1e-9, 'cost per million: input, cached input, output');
check(rules.readUsage({ prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 4 } }).cachedTokens === 4, 'OpenAI-style cached tokens');
check(rules.estimateCostFromText(1500, 150) > 0, 'no usage: estimated from text');

// When she may NOT ask: only what cannot be (12-05, user: anytime, only her wish).
const H = 60 * 60 * 1000;
const base = { busy: false, lastDeclinedAt: 0, lastOfferAt: 0, lastUserMessageAt: 0, now: 10 * H, offersToday: 0, spentToday: 0 };
const may = (state: typeof base & { budget?: number }) => rules.learningOfferBlockedBy(state) === null;
check(may(base), 'budget left, nothing pending: she may ask');
check(may({ ...base, lastOfferAt: 10 * H - 0.2 * H, offersToday: 9, lastDeclinedAt: 10 * H - 0.5 * H }), 'no limit on how often or how soon after a no');
check(!may({ ...base, spentToday: 2.8 }), 'not when the ¥3 is nearly used up');
check(!may({ ...base, busy: true }), 'not while a session runs or her question is still open');
{
  const notes = rules.learningOfferNotes({ lastDeclinedAt: 10 * H - 2 * H, lastOfferAt: 10 * H - H, lastUserMessageAt: 10 * H - 3 * H, now: 10 * H, offersToday: 2 });
  check(notes.length === 3 && notes[0].includes('还没回') && notes[1].includes('2 小时前') && notes[2].includes('2 次'), 'she is told the facts (unanswered, said no, how many) and decides');
  check(rules.learningOfferNotes({ ...base }).length === 0, 'nothing to say: no notes');
}
check(rules.buildPlanInstruction({ interest: '想看看极光是怎么形成的', name: '小桃', recentTopics: [] }).includes('极光'), 'her own wish decides what the plan is about');

// Her plan and the answer to her question.
const plan = rules.parseLearningPlan('好的 {"site":"B站","topic":"看看最近的独立游戏","query":"独立游戏 推荐","ask":"我想去B站刷一会儿视频区，看看最近的独立游戏，可以吗？"}');
check(plan?.site === 'B站' && plan.query === '独立游戏 推荐' && /可以吗/u.test(plan.ask), 'plan parsed from her JSON');
check(rules.parseLearningPlan('{"site":"B站"}') === null && rules.parseLearningPlan('not json') === null, 'incomplete plan refused');
check(/先问|问他行不行/u.test(rules.buildPlanInstruction({ name: '她', recentTopics: ['B站·猫'] })) && rules.buildPlanInstruction({ name: '她', recentTopics: ['B站·猫'] }).includes('B站·猫'), 'plan prompt: ask the user, avoid recent topics');
for (const text of ['可以', '好呀', '去吧', '嗯', '行']) check(rules.classifyLearningAnswer(text) === 'yes', `yes: ${text}`);
for (const text of ['不用了', '别去', '下次吧', '算了']) check(rules.classifyLearningAnswer(text) === 'no', `no: ${text}`);
check(rules.classifyLearningAnswer('你今天吃饭了吗还有那个视频') === null, 'ordinary chat is not an answer');
check(rules.siteSearchUrl('B站', '猫 视频').startsWith('https://search.bilibili.com/all?keyword=') && rules.siteSearchUrl('某个论坛', 'x') === '', 'site search pages');

// Where her curiosity goes (user 11-20: not always her persona's interests).
let seed = 7;
const seeded = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const learned = (direction: 'new-field' | 'follow-up' | 'own-interest', field: string) => ({ direction, field, summary: '学到了一些有意思的东西，挺好', topic: `关于${field}` });
check(rules.chooseLearningDirection([], () => 0.9).kind !== 'follow-up', 'nothing learned yet: no follow-up');
const counts = { 'follow-up': 0, 'new-field': 0, 'own-interest': 0 };
for (let index = 0; index < 4000; index += 1) counts[rules.chooseLearningDirection([learned('new-field', '天文和宇宙')], seeded).kind] += 1;
check(counts['new-field'] > 1800 && counts['new-field'] < 2200 && counts['follow-up'] > 850 && counts['own-interest'] > 850, `about half new, a quarter each (${JSON.stringify(counts)})`);
check(Array.from({ length: 200 }, () => rules.chooseLearningDirection([learned('own-interest', '冰雕')], seeded).kind).every((kind) => kind !== 'own-interest'), 'own interest not twice in a row');
const recentFields = ['天文和宇宙', '历史故事', '各地美食', '音乐', '建筑和城市', '心理学'];
const past = recentFields.map((field) => learned('new-field', field));
let repeated = 0;
for (let index = 0; index < 500; index += 1) { const direction = rules.chooseLearningDirection(past, seeded); if (direction.kind === 'new-field' && recentFields.includes(direction.field!)) repeated += 1; }
check(repeated === 0, 'a new field is never one of her last six');
const follow = rules.chooseLearningDirection([learned('new-field', '海洋')], () => 0.6);
check(follow.kind === 'follow-up' && Boolean(follow.previous?.includes('关于海洋')), 'follow-up carries what she learned');
const newInstruction = rules.buildPlanInstruction({ direction: { field: '天文和宇宙', kind: 'new-field' }, name: '她', recentTopics: [] });
check(newInstruction.includes('天文和宇宙') && /不决定看什么/u.test(newInstruction) && /不用和你的爱好有关/u.test(newInstruction), 'new field: the persona shapes how she sees it, not what');
check(/线头/u.test(rules.buildPlanInstruction({ direction: { kind: 'follow-up', previous: '冰雕：先画线再下大料' }, name: '她', recentTopics: [] })), 'follow-up: a thread from last time');
const drawn = rules.parseLearningPlan('{"site":"B站","topic":"黑洞是怎么被拍到的","query":"黑洞照片","field":"物理","ask":"我想去B站看看黑洞是怎么拍到的，行吗？"}', { field: '天文和宇宙', kind: 'new-field' });
check(drawn?.direction === 'new-field' && drawn.field === '天文和宇宙', 'the drawn field is recorded (so later trips avoid it)');

// Session instruction and result.
const instruction = rules.buildSessionInstruction({ budgetYuan: 2.5, name: '她', persona: '', plan: plan! });
check(/只是资料/u.test(instruction) && /不登录、不点赞、不评论、不发私信/u.test(instruction), 'pages are material only; no login, likes, comments, messages');
check(/自己再搜一下/u.test(instruction) && /2\.50/u.test(instruction), 'looks up what she does not understand; knows her budget');
const result = rules.parseLearningResult({
  memories: [{ content: '我发现自己挺喜欢像素风的独立游戏', url: 'https://www.bilibili.com/video/BV1', why: '画面很舒服' }, { content: '' }],
  pages: [{ title: 'x', url: 'javascript:alert(1)' }, { title: '视频', url: 'https://www.bilibili.com/video/BV1' }],
  shares: [{ title: '一个像素游戏', url: 'https://www.bilibili.com/video/BV1', why: '他喜欢这种' }],
  summary: '看了几个独立游戏的视频。',
});
check(result.memories.length === 1 && result.pages.length === 1 && result.pages[0].url.startsWith('https://') && result.shares.length === 1, 'result: empty memories and non-web links dropped');
const share = rules.buildShareInstruction({ plan: plan!, result });
check(share.includes('https://www.bilibili.com/video/BV1') && /链接原样附上/u.test(share) && /这不是用户发来的消息/u.test(share), 'she shares with the link, in her own words');

// Budget across characters and the diary.
webLearningStore.reset();
webLearningStore.addSpend(1.2);
webLearningStore.addSpend(1.0);
check(Math.abs(webLearningStore.spentOn() - 2.2) < 1e-9 && Math.abs(webLearningStore.leftToday() - 0.8) < 1e-9, 'all characters add to one daily total');
webLearningStore.addSpend(5);
check(webLearningStore.leftToday() === 0, 'never below zero left');
const now = Date.now();
const entry = (id: string, startedAt: number, site: string, topic: string) => ({ costYuan: 0.1, endedAt: startedAt + 1000, id, memoriesProposed: 0, pages: [], petId: 'p1', petName: '她', shares: [], site, startedAt, status: 'done' as const, summary: 's', topic });
// Yesterday at noon (now - 26 h was the day before yesterday when run just after midnight).
const yesterdayNoon = new Date(now); yesterdayNoon.setDate(yesterdayNoon.getDate() - 1); yesterdayNoon.setHours(12, 0, 0, 0);
webLearningStore.addEntry(entry('a', yesterdayNoon.getTime(), 'B站', '独立游戏'));
webLearningStore.addEntry(entry('b', now - H, '知乎', '咖啡怎么冲'));
const entries = webLearningStore.get().entries;
check(rules.findDiaryEntry(entries, '昨天看B站那条', now)?.id === 'a', 'finds “昨天看B站那条”');
check(rules.findDiaryEntry(entries, '咖啡', now)?.id === 'b' && rules.findDiaryEntry(entries, '天气', now) === null, 'finds by topic; nothing for an unknown one');
check(webLearningStore.removeEntry('a') && !webLearningStore.removeEntry('a') && webLearningStore.get().entries.length === 1, 'deleted once');
check(memory.has('desktop-pet.web-learning.v1'), 'kept in shared storage');

// Phase 2: watching videos (muted, subtitles + frames) and sites that do not load here.
const watch = await import('../src/web-learning/webLearningWatch');
const { isLoadFailure } = await import('../src/web-learning/webLearningSession');
let lines: string[] = [];
for (const caption of ['今天我们来看', '今天我们来看黑洞', '今天我们来看黑洞', '它是怎么被拍到的', '']) lines = watch.appendCaption(lines, caption);
check(lines.length === 2 && lines[0] === '今天我们来看黑洞' && lines[1] === '它是怎么被拍到的', 'subtitles collected once each, growing lines merged');
const report = watch.formatWatchReport({ captions: lines, duration: 615, looks: [{ at: 21, text: '一张黑洞照片' }], title: '黑洞是怎么拍到的', watchedSeconds: 140 });
check(report.includes('《黑洞是怎么拍到的》') && report.includes('10 分 15 秒') && report.includes('前 140 秒') && report.includes('（第 21 秒）一张黑洞照片') && /静音/u.test(report), 'watch report: title, length, how much, subtitles, frames');
check(/没有可读的字幕/u.test(watch.formatWatchReport({ captions: [], duration: 0, looks: [], title: '', watchedSeconds: 0 })), 'no subtitles is said plainly');
check(isLoadFailure('打不开：timeout') && isLoadFailure('标题：search.bilibili.com\n无法访问此网站 ERR_TIMED_OUT') && !isLoadFailure('标题：黑洞\n这是一个关于黑洞的视频'), 'a page that did not load is recognized');
webLearningStore.markUnreachable('B站', now);
check(webLearningStore.unreachableSites(now).includes('B站') && !webLearningStore.unreachableSites(now + 25 * H).includes('B站'), 'an unreachable site is avoided for a day');
const avoiding = rules.buildPlanInstruction({ name: '她', recentTopics: [], unreachable: ['B站'] });
check(/打不开，别选：B站/u.test(avoiding) && /YouTube/u.test(avoiding), 'plans avoid it and go to YouTube for videos');
check(/watch 在你自己的浏览器里看一个视频/u.test(instruction) && /静音/u.test(instruction), 'the session knows it can watch videos (muted)');
const { createRequire } = await import('node:module');
const requireCjs = createRequire(import.meta.url);
const { normalizeBrowserControlAction } = requireCjs('../electron/browserSearchRules.cjs');
const { CONTROL_SCRIPTS } = requireCjs('../electron/browserSearchVideo.cjs');
check(['video_state', 'video_control', 'video_frame'].every((action) => normalizeBrowserControlAction(action) === action), 'her browser knows the video actions');
check(['mute_play', 'pause', 'subtitles_on', 'skip_ad'].every((op) => typeof CONTROL_SCRIPTS[op] === 'string') && /muted = true/u.test(CONTROL_SCRIPTS.mute_play), 'fixed video scripts only; playing is always muted');

// Inviting other characters along (0–2); they react in her chat afterwards.
const companions = [{ name: '小玲', petId: 'p2' }, { name: '温柔小桃', petId: 'p3' }, { name: '甜心小桃', petId: 'p5' }];
check(rules.resolveInvites(['小玲', '温柔小桃', '甜心小桃'], companions).length === 2, 'at most two invited');
check(rules.resolveInvites(['温柔'], companions)[0]?.petId === 'p3' && rules.resolveInvites(['不存在的人', 7, ''], companions).length === 0, 'names matched to her companions; unknown ones dropped');
check(rules.resolveInvites(['小玲', '小玲'], companions).length === 1 && rules.resolveInvites('小玲', companions).length === 0, 'no duplicates; only a list counts');
const withCompanions = rules.buildPlanInstruction({ companions: ['小玲', '温柔小桃'], name: '她', recentTopics: [] });
check(withCompanions.includes('小玲、温柔小桃') && /不是每次都要叫/u.test(withCompanions) && /最多两个/u.test(withCompanions) && !/家里/u.test(withCompanions), 'plan may invite (not every time, max two, no family assumption)');
const invited = rules.parseLearningPlan('{"site":"YouTube","topic":"黑洞","query":"黑洞","field":"天文","invite":["小玲"],"ask":"我想叫上小玲一起去YouTube看黑洞，行吗？"}', undefined, companions);
check(invited?.invite?.[0]?.petId === 'p2', 'invite parsed into her companions');
const reaction = rules.buildCompanionReactionInstruction({ learnerName: '高冷小桃', plan: invited!, result });
check(reaction.includes('你刚和高冷小桃一起上网看了') && /自己的性格/u.test(reaction) && /这不是用户发来的消息/u.test(reaction), 'an invited character reacts in her own way');

// To the phone when the user is away: WeChat first, QQ as fallback; nothing without a bridge.
const phone = await import('../src/web-learning/phoneShare');
check(await phone.sendToPhone('x') === null && phone.phoneChannelsAvailable().length === 0, 'no bridge on: nothing sent');
const sent: string[] = [];
const offQq = phone.registerPhoneSender('qq', async (text) => { sent.push(`qq:${text}`); return true; });
let weixinWorks = true;
const offWeixin = phone.registerPhoneSender('weixin', async (text) => { if (!weixinWorks) return false; sent.push(`weixin:${text}`); return true; });
check(await phone.sendToPhone('她：看到一个好玩的') === 'weixin' && sent.at(-1) === 'weixin:她：看到一个好玩的', 'WeChat first');
weixinWorks = false;
check(await phone.sendToPhone('第二条') === 'qq' && sent.at(-1) === 'qq:第二条', 'QQ when WeChat does not take it');
offWeixin(); offQq();
check(phone.phoneChannelsAvailable().length === 0, 'a bridge turned off unregisters');
check(await phone.isUserAway(async () => 11 * 60) && !(await phone.isUserAway(async () => 30)) && !(await phone.isUserAway(async () => { throw new Error('x'); })), 'away = 10 minutes without input');
check(rules.OFFER_LIMITS.phoneOfferOpenMs > rules.OFFER_LIMITS.offerOpenMs, 'a question sent to the phone stays open longer');

// The daily limit is the user's setting (11-21), ¥3 only the default; the feature is a built-in plugin.
const learningSettings = await import('../src/web-learning/webLearningSettings');
check(learningSettings.normalizeWebLearningSettings(undefined).dailyBudgetYuan === 3 && learningSettings.dailyBudgetOf({}) === 3, 'default ¥3 (old configs too)');
check(learningSettings.clampDailyBudget('5') === 5 && learningSettings.clampDailyBudget(0) === 0.5 && learningSettings.clampDailyBudget(999) === 50 && learningSettings.clampDailyBudget('abc') === 3 && learningSettings.clampDailyBudget(2.34) === 2.3, 'typed values kept within ¥0.5–50, to 0.1');
webLearningStore.reset();
webLearningStore.addSpend(2.5);
check(webLearningStore.budget() === 3 && Math.abs(webLearningStore.leftToday() - 0.5) < 1e-9, 'without a setting: ¥3');
webLearningStore.setBudget(10);
check(webLearningStore.budget() === 10 && Math.abs(webLearningStore.leftToday() - 7.5) < 1e-9, 'the user\'s ¥10 is what is left from');
check(may({ ...base, budget: 10, spentToday: 2.8 }) && !may({ ...base, budget: 3, spentToday: 2.8 }), 'offers follow the user\'s limit');
webLearningStore.setBudget(1000);
check(webLearningStore.budget() === 50, 'the store also keeps the limit in range');
webLearningStore.reset();
webLearningStore.addEntry(entry('b', now - H, '知乎', '咖啡怎么冲')); // the delete checks below use it
const pluginJson = (await import('../src/plugins/builtin/web-learning.plugin.json')).default as { capabilityIds: string[]; settingsPageId: string; roleScoped: boolean };
check(pluginJson.settingsPageId === 'platform-web-learning' && pluginJson.roleScoped && ['web_learning.go', 'web_learning.status', 'web_learning.diary_delete'].every((id) => pluginJson.capabilityIds.includes(id)), 'built-in plugin: its capabilities, per character, own settings page');
const { isCapabilityEnabledForPet } = await import('../src/plugins/pluginCapabilityAccess');
const { setPluginEnabledForPet } = await import('../src/plugins/pluginRoleAccess');
check(isCapabilityEnabledForPet('web_learning.go', 'pet-a'), 'on by default for every character');
setPluginEnabledForPet('native:web-learning', 'pet-a', false);
check(!isCapabilityEnabledForPet('web_learning.go', 'pet-a') && isCapabilityEnabledForPet('web_learning.go', 'pet-b') && isCapabilityEnabledForPet('memory.neural_delete', 'pet-a'), 'switched off for one character: her learning tools are gone (deleting memories is not part of it)');
const { isWebLearningOnFor } = await import('../src/web-learning/useWebLearning');
check(!isWebLearningOnFor('pet-a') && isWebLearningOnFor('pet-b'), 'she does not ask or get invited when it is off for her');
setPluginEnabledForPet('native:web-learning', 'pet-a', true);
const navigation = await import('../src/components/settings/settingsControlCenterNavigation');
check(navigation.resolveSettingsPageRoute('platform-web-learning').pluginId === 'native:web-learning', 'its settings page opens inside the plugin market');

// Capabilities.
const ids = new Set(listPlatformCapabilities().map((capability) => capability.id));
for (const id of ['web_learning.go', 'web_learning.status', 'web_learning.diary_delete', 'memory.neural_delete']) check(ids.has(id), `capability ${id}`);
const go = listPlatformCapabilities().find((capability) => capability.id === 'web_learning.go')!;
check(go.risk === 'change' && /去B站学习/u.test(go.describe({ query: 'x', site: 'B站', topic: '看猫' })), 'going asks the user first (card shows where)');
const del = listPlatformCapabilities().find((capability) => capability.id === 'web_learning.diary_delete')!;
let asked = '';
const refused = await del.run({ configRef: { current: {} as never }, onUpdateConfig: () => undefined, requestApproval: async (request) => { asked = request.detail; return false; } }, { which: '咖啡' });
check(refused.ok && /没删/u.test(refused.text) && asked.includes('咖啡怎么冲') && webLearningStore.get().entries.length === 1, 'delete shows the exact entry; no confirm, no delete');
const done = await del.run({ configRef: { current: {} as never }, onUpdateConfig: () => undefined, requestApproval: async () => true }, { which: '咖啡' });
check(done.ok && webLearningStore.get().entries.length === 0, 'confirmed: deleted');

console.log(`web-learning smoke: ${checks} checks passed`);
