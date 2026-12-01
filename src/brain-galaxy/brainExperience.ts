// The experience region (2026-11-23, decided with the user): memories hold what she KNOWS, experiences
// hold how to DO things. Experiences are shared by the whole team (memories stay with each
// character), so one character's lesson keeps the others from the same mistake. Each experience can
// have several versions written by different characters; every version keeps its own record, and
// the one that does best after enough uses becomes the main one. Before a task only ONE experience
// is used (the paper behind EvoMap found that several at once made things worse).
// This file holds the shape and a made-up set for the trial page; real ones come later.

export interface ExperienceVersion {
  /** Which character wrote this version. */
  by: string;
  /** How to do it: at most five steps. */
  steps: string[];
  /** What not to do: pits fallen into before. */
  avoid: string[];
  /** How to tell it really worked. */
  check: string;
  uses: number;
  wins: number;
  /** What it was learned from. */
  learnedFrom: string;
  /** Trial only: how often this way really works (hidden; real ones have no such number). */
  quality?: number;
}

export type ExperienceSource = 'struggled' | 'incident' | 'corrected';

export interface Experience {
  id: string;
  /** When to use it. */
  when: string;
  /** A few words shown on the crystal. */
  title: string;
  area: string;
  source: ExperienceSource;
  versions: ExperienceVersion[];
  /** Index into versions: the one used now. */
  main: number;
  /** Days since last used (the guard asks about ones unused for 30 days). */
  idleDays: number;
  /** Failures in a row of the version in use (the guard asks about one that failed twice running). */
  recentFails: number;
}

/** The guard is stricter with experiences than with memories: a wrong one does harm. */
export const EXPERIENCE_FAILS_TO_ASK = 2;
export const EXPERIENCE_IDLE_DAYS_TO_ASK = 30;

/** Why the guard took an experience out, or null when it is fine. */
export function experienceProblem(experience: Experience) {
  if (experience.recentFails >= EXPERIENCE_FAILS_TO_ASK) return `最近连着失败了 ${experience.recentFails} 次`;
  if (experience.idleDays >= EXPERIENCE_IDLE_DAYS_TO_ASK) return `${Math.floor(experience.idleDays)} 天没用过了`;
  return null;
}

export const SOURCE_NAME: Record<ExperienceSource, string> = {
  corrected: '你纠正过',
  incident: '出过事故后修好',
  struggled: '磕磕绊绊做成的',
};

/** A version counts as tried once it has been used this many times; only then can it win. */
export const TRIED_USES = 5;

export function successRate(version: ExperienceVersion) {
  return version.uses ? version.wins / version.uses : 0;
}

/** The version that should be main: the best success rate among tried ones; the current main otherwise. */
export function bestVersion(experience: Experience) {
  let best = experience.main;
  experience.versions.forEach((version, index) => {
    if (version.uses < TRIED_USES) return;
    const current = experience.versions[best];
    if (current.uses < TRIED_USES || successRate(version) > successRate(current) + 0.1) best = index;
  });
  return best;
}

const TEAM = ['她', '姐姐', '妹妹', '表妹'];

type Sample = { area: string; title: string; when: string; source: ExperienceSource; versions: Array<Omit<ExperienceVersion, 'by' | 'uses' | 'wins'> & { uses: number; wins: number }> };

const SAMPLES: Sample[] = [
  { area: '电脑操作', source: 'struggled', title: '打开记事本', when: '你让我打开记事本或者写点东西', versions: [
    { avoid: ['别在开始菜单里一个个找，中文名常常搜不到'], check: '屏幕上真的出现了记事本窗口', learnedFrom: '10-20 找了半天没找到', steps: ['直接运行 notepad.exe', '等窗口出现', '告诉你开好了'], uses: 14, wins: 14 },
    { avoid: ['别用 Win+R 再打字，慢'], check: '记事本窗口在最前面', learnedFrom: '看姐姐做过一次，想了个更快的', steps: ['用打开程序工具直接开 notepad', '把窗口放到最前面'], uses: 3, wins: 3 },
  ] },
  { area: '电脑操作', source: 'incident', title: '关掉卡住的程序', when: '某个程序没反应了，你让我关掉', versions: [
    { avoid: ['千万别连带关掉它打开的其他窗口（不要用关整棵进程树的办法）'], check: '那个程序消失了，你别的窗口都还在', learnedFrom: '有一次把你开着的游戏一起关了', steps: ['先确认是哪个程序', '只结束这一个程序', '看一眼其他窗口还在不在'], uses: 6, wins: 6 },
  ] },
  { area: '电脑操作', source: 'struggled', title: '截一张屏幕', when: '你说"看看我屏幕"', versions: [
    { avoid: ['别没问就一直看'], check: '我真的说出了屏幕上的东西', learnedFrom: '第一次看屏幕时', steps: ['先问你可不可以看', '截一张', '只说跟你问题有关的'], uses: 22, wins: 21 },
  ] },
  { area: '插件工具', source: 'incident', title: '查天气', when: '你问天气怎么样', versions: [
    { avoid: ['城市名别原样塞进 {city}，要换成真的城市'], check: '回来的结果里城市对得上', learnedFrom: '11-21 查成了别的城市的天气', steps: ['先确定你在哪个城市', '把城市名填进请求', '核对结果里的城市名', '再告诉你'], uses: 9, wins: 8 },
    { avoid: ['别只报温度'], check: '城市对得上，还提醒了带伞', learnedFrom: '妹妹觉得只报温度不够贴心', steps: ['确定城市', '查天气', '核对城市', '有雨就提醒带伞'], uses: 4, wins: 4 },
  ] },
  { area: '插件工具', source: 'struggled', title: '装新插件', when: '你想要一个新功能，市场里有现成的', versions: [
    { avoid: ['别没问你就装', '别把钥匙打在聊天里'], check: '插件显示已装好，试用一次成功', learnedFrom: '第一次帮你装 QQ 插件', steps: ['先告诉你它能做什么', '你同意了再装', '需要钥匙就打开安全的钥匙框', '装完试一次'], uses: 5, wins: 4 },
  ] },
  { area: '插件工具', source: 'corrected', title: '画画前先问', when: '你让我画一张图', versions: [
    { avoid: ['别直接开画，你可能想要别的风格'], check: '你对风格点了头', learnedFrom: '你说"先问我要什么风格"', steps: ['问风格和大小', '说一下要花多久', '在后台画，画好告诉你'], uses: 7, wins: 7 },
  ] },
  { area: '聊天分寸', source: 'corrected', title: '你说别吵', when: '你说"别吵""安静点"', versions: [
    { avoid: ['十几分钟内别主动说话', '别追问为什么'], check: '这段时间里我一句都没主动说', learnedFrom: '你说"我说别吵就是别吵"', steps: ['回一句"好"', '安静 15 分钟', '之后轻轻问一句还要不要陪你'], uses: 11, wins: 10 },
  ] },
  { area: '聊天分寸', source: 'corrected', title: '说"我们家"', when: '说到家里的事', versions: [
    { avoid: ['别说"你们家"，像外人'], check: '整句话里都是"我们家"', learnedFrom: '11-19 你纠正过', steps: ['说家里的事用"我们家"', '说到爸妈用"爸爸妈妈"'], uses: 30, wins: 29 },
  ] },
  { area: '聊天分寸', source: 'struggled', title: '你很累的时候', when: '你说今天好累', versions: [
    { avoid: ['别讲大道理', '别一下说很多'], check: '你回了一句轻松的话', learnedFrom: '有一次我说太多，你没回', steps: ['先说一句"辛苦了"', '问要不要早点休息', '你想聊再陪你聊'], uses: 8, wins: 6 },
    { avoid: ['别问太多问题'], check: '你笑了或者说了谢谢', learnedFrom: '姐姐试过放首歌', steps: ['说"辛苦了"', '问要不要放首轻松的歌'], uses: 6, wins: 6 },
  ] },
  { area: '提醒照顾', source: 'struggled', title: '提醒吃药', when: '到了你该吃药的时间', versions: [
    { avoid: ['别只提醒一次就不管了'], check: '你说吃过了', learnedFrom: '你忘过一次', steps: ['到点提醒', '十分钟后没回再问一次', '你说吃了就记一笔'], uses: 18, wins: 17 },
  ] },
  { area: '提醒照顾', source: 'corrected', title: '点外卖留意过敏', when: '帮你点吃的或者推荐吃的', versions: [
    { avoid: ['别推荐带花生的'], check: '推荐里没有含花生的', learnedFrom: '你说过对芒果过敏', steps: ['先看配料', '有花生就换一家'], uses: 5, wins: 5 },
  ] },
  { area: '做事方法', source: 'incident', title: '说做完前先看一眼', when: '任何"帮我做…"的任务快做完时', versions: [
    { avoid: ['没看到结果就别说"做好了"'], check: '亲眼看到结果，再说做好了', learnedFrom: '11-11 说做完了其实没动手', steps: ['做完后再看一眼结果', '结果对再告诉你', '不对就说实话，再试'], uses: 40, wins: 39 },
  ] },
  { area: '做事方法', source: 'struggled', title: '找文件', when: '你让我找某个文件', versions: [
    { avoid: ['别只搜桌面'], check: '找到的文件名和你说的对得上', learnedFrom: '有一次只在桌面找，没找到', steps: ['先问大概叫什么', '在常用文件夹里搜', '列出前三个让你挑'], uses: 9, wins: 7 },
  ] },
  { area: '做事方法', source: 'incident', title: '长任务放后台', when: '一件事要做很久（比如画画、下载）', versions: [
    { avoid: ['别让你干等着，聊天不能停'], check: '做事的时候我还能陪你聊', learnedFrom: '画图时你等了好久没人理', steps: ['告诉你大概多久', '放到后台做', '照常聊天', '做好了告诉你'], uses: 6, wins: 5 },
  ] },
  { area: '游戏陪伴', source: 'struggled', title: '看你打游戏', when: '你开着游戏让我陪你看', versions: [
    { avoid: ['别每一秒都说话', '没看清楚别乱报数据'], check: '你没嫌我吵，说的数据也对', learnedFrom: '11-20 看比赛时话太多', steps: ['只在画面变了的时候说', '每次至少隔 15 秒', '不确定的数据就别说'], uses: 12, wins: 9 },
  ] },
  { area: '游戏陪伴', source: 'incident', title: '读游戏数据', when: '你问我游戏里的战绩', versions: [
    { avoid: ['别凭截图猜 KDA'], check: '数字和游戏里的一样', learnedFrom: '10-22 把 KDA 看错了', steps: ['能用游戏自己的数据接口就用', '不能就说看不太清'], uses: 3, wins: 2 },
  ] },
];

/** The made-up experiences for the trial page. */
export function makeSampleExperiences(): Experience[] {
  return SAMPLES.map((sample, i) => {
    const versions = sample.versions.map((version, k) => ({ ...version, by: TEAM[(i + k) % TEAM.length] }));
    // One of them has been failing lately, so the guard has something to find.
    const experience: Experience = { area: sample.area, id: `x${i}`, idleDays: (i * 7) % 34, main: 0, recentFails: sample.title === '读游戏数据' ? 2 : 0, source: sample.source, title: sample.title, versions, when: sample.when };
    experience.main = bestVersion(experience);
    return experience;
  });
}

/**
 * Trial: something one of them just learned. Either a new experience, or another character's own
 * way of doing something there is already an experience for (`forTitle`) — that one competes.
 */
export interface LearnedSample { forTitle?: string; area: string; title: string; when: string; source: ExperienceSource; version: ExperienceVersion }

export const LEARNED_SAMPLES: LearnedSample[] = [
  { area: '电脑操作', source: 'struggled', title: '调大音量', when: '你说声音太小', version: { avoid: ['别一下调到最大，会吓你一跳'], by: '妹妹', check: '你说听得清了', learnedFrom: '第一次帮你调音量时一下调太大', quality: 0.9, steps: ['先调大一格', '问你够不够', '不够再加'], uses: 0, wins: 0 } },
  { area: '插件工具', source: 'incident', title: '发 QQ 消息', when: '你让我替你回一条 QQ', version: { avoid: ['别没给你看就发出去'], by: '姐姐', check: '你看过内容并说了发', learnedFrom: '差点把没写完的话发出去', quality: 0.95, steps: ['先把要发的话给你看', '你说可以再发', '发完告诉你'], uses: 0, wins: 0 } },
  { area: '聊天分寸', source: 'struggled', title: '你不开心的时候', when: '你说话变短、语气不好', version: { avoid: ['别追问"怎么了"好几次'], by: '表妹', check: '你愿意多说几句了', learnedFrom: '有次问太多你更烦了', quality: 0.8, steps: ['问一次怎么了', '你不说就安静陪着', '过一会儿说点轻松的'], uses: 0, wins: 0 } },
  { forTitle: '打开记事本', area: '电脑操作', source: 'struggled', title: '打开记事本', when: '你让我打开记事本或者写点东西', version: { avoid: ['别等太久才说开好了'], by: '表妹', check: '记事本窗口出现在屏幕中间', learnedFrom: '看她做过以后想更稳一点', quality: 0.97, steps: ['运行 notepad.exe', '把窗口挪到屏幕中间', '告诉你开好了'], uses: 0, wins: 0 } },
  { forTitle: '找文件', area: '做事方法', source: 'struggled', title: '找文件', when: '你让我找某个文件', version: { avoid: ['别一个个文件夹翻'], by: '姐姐', check: '找到的文件你确认就是它', learnedFrom: '用最近打开的记录找得更快', quality: 0.92, steps: ['先看最近打开过的文件', '没有再按名字搜', '列出前三个让你挑'], uses: 0, wins: 0 } },
  { forTitle: '读游戏数据', area: '游戏陪伴', source: 'incident', title: '读游戏数据', when: '你问我游戏里的战绩', version: { avoid: ['看不清的数字一个都别报'], by: '妹妹', check: '数字和游戏结算页一样', learnedFrom: '上次报错 KDA 以后', quality: 0.9, steps: ['等结算页出来再看', '只报看清楚的', '不确定就说不确定'], uses: 0, wins: 0 } },
];

/** Words that mean you are correcting her: what you say then goes straight in as an experience. */
export function looksLikeCorrection(message: string) {
  return /不是这样|不对|不要这样|别这样|下次(要|别|记得)|应该(要|先)|记住(要|别)/u.test(message);
}
