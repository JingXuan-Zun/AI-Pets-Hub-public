// The memory brain as nested levels (2026-11-22, user: like Jarvis's brain in Iron Man — a sphere
// made of neuron systems; fly in to see the categories, fly further to single neurons, like
// galaxies → star clusters → stars). This file only holds the shape of the data and a made-up
// brain for trying the look; the real memories are connected later.

export interface BrainMemory {
  id: string;
  text: string;
  /** A few words shown on the neuron itself (the full text opens on click). */
  summary: string;
  /** 0..1: how important / how often used — bigger and brighter. */
  importance: number;
  /** 0..1: when it was learned, in order (0 = first). The growth slider shows memories up to it. */
  birth: number;
  clusterId: string;
  /** Real memories: protected ones are permanent (made-up ones are guessed from their words). */
  permanent?: boolean;
  /** Real memories: the day it was remembered, relative to today (negative = days ago). */
  bornDay?: number;
}

export interface BrainCluster { id: string; name: string; galaxyId: string; memories: BrainMemory[] }
export interface BrainGalaxy { id: string; name: string; hue: number; clusters: BrainCluster[] }
export interface BrainLink { a: string; b: string; strength: number }
export interface BrainData { galaxies: BrainGalaxy[]; links: BrainLink[] }

/** Small seeded random, so the made-up brain looks the same every time. */
export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAMPLE: Array<{ name: string; hue: number; clusters: string[] }> = [
  { clusters: ['妈妈', '爸爸', '你的工作', '你的身体', '家里的事', '你的朋友', '亲戚', '家里的猫'], hue: 0.1, name: '你和家人' },
  { clusters: ['吃的', '游戏', '音乐', '作息', '讨厌的东西', '穿衣风格', '喝的'], hue: 0.07, name: '喜好习惯' },
  { clusters: ['这个月', '上个月', '搬家', '一起看的视频', '重要的日子', '去年', '小时候'], hue: 0.12, name: '经历日记' },
  { clusters: ['画画', '编程', '天气', '游戏攻略', '上网学到的', '做饭', '历史'], hue: 0.14, name: '知识技能' },
  { clusters: ['性格', '说话方式', '成长记录', '心情', '小秘密'], hue: 0.05, name: '她自己' },
  { clusters: ['姐妹们', '群聊', '别的角色', '吵过的架'], hue: 0.16, name: '其他角色' },
  { clusters: ['项目进度', '学的课', '截止日期', '同事', '开会'], hue: 0.09, name: '工作学习' },
  { clusters: ['睡眠', '运动', '看病', '吃药', '心情低落'], hue: 0.11, name: '健康身体' },
  { clusters: ['常去的店', '旅行', '老家', '想去的地方', '公司附近'], hue: 0.13, name: '地点旅行' },
  { clusters: ['想做的游戏', '存钱', '今年目标', '想学的东西'], hue: 0.06, name: '梦想计划' },
];

// Made-up sentences, so the note cards can be judged with something to read.
const OPENINGS = ['那天聊到', '你说过', '记得', '你提到', '我注意到', '上次', '你跟我讲', '有一次'];
const DETAILS: Array<[string, string]> = [
  ['周末想出去走走，但又怕下雨，最后说看天气再定。', '周末想出去走走'],
  ['最近睡得有点晚，说好以后十二点前放下手机。', '十二点前睡'],
  ['这件事你很在意，说起来的时候语气都认真了。', '你很在意这件事'],
  ['你笑着说下次一定要试试，还让我到时候提醒你。', '下次要试试'],
  ['那段时间有点累，但你说熬过去就好了。', '那阵子很累'],
  ['你说这个比上次那个好多了，开心了一整晚。', '比上次好多了'],
  ['我们一起想了好几个办法，最后选了最简单的那个。', '选了最简单的办法'],
  ['你说小时候也是这样，一下子想起了好多事。', '想起小时候'],
  ['那天你回来得很晚，饭都凉了还是吃得很香。', '回来很晚'],
  ['你说不喜欢太吵的地方，安静一点的才自在。', '喜欢安静'],
  ['你给我看了照片，说下次带我也去看看。', '想带我去看看'],
  ['你说这周事情特别多，周五之前一定要做完。', '周五前做完'],
  ['你买了新的东西，拆开的时候特别开心。', '买了新东西'],
  ['那天下大雨，你没带伞，淋得透湿回来的。', '淋雨回来'],
  ['你说想早点存够钱，然后去做自己喜欢的事。', '想早点存够钱'],
  ['你跟我抱怨了半天，说完心里舒服多了。', '抱怨完舒服了'],
  ['你说最近在学新东西，虽然难但挺有意思。', '在学新东西'],
  ['你半夜突然想吃宵夜，最后还是忍住了。', '忍住没吃宵夜'],
  ['你说好久没回去了，有点想那边的人。', '想回去看看'],
  ['你认真地说，以后一定要把这个做出来。', '一定要做出来'],
  ['你说那个人说话很好笑，你们聊了一整个下午。', '聊了一下午'],
  ['你说身体有点不舒服，我让你早点休息。', '有点不舒服'],
  ['你说那天的天空特别好看，还拍了好几张。', '天空很好看'],
  ['你说现在每天都会做一点，积少成多。', '每天做一点'],
  ['你很得意地说，这次终于赢了。', '终于赢了'],
];
// The kind of thing to keep forever (health, dates, promises): rare, as in life.
const PERMANENT_DETAILS: Array<[string, string]> = [
  ['你特意交代过，这个千万别忘了。', '千万别忘'],
  ['你对芒果过敏，吃东西前一定要看清楚。', '对芒果过敏'],
  ['妈妈的生日是三月十二号，你说别忘了提醒你。', '妈妈生日 3·12'],
  ['你答应过妹妹暑假带她去海边。', '答应带妹妹去海边'],
];
function sampleMemory(topic: string, random: () => number) {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const [detail, summary] = random() < 0.012 ? pick(PERMANENT_DETAILS) : pick(DETAILS);
  return { summary, text: `${pick(OPENINGS)}${topic}：${detail}` };
}

/** A made-up brain of about `total` memories, for trying the look. */
export function makeSampleBrain(total = 1500, seed = 7, groupCount = SAMPLE.length): BrainData {
  const random = seededRandom(seed);
  // More categories than the ten made-up ones (11-25, user: try 100): the ten again, numbered.
  const samples = Array.from({ length: Math.max(1, groupCount) }, (_, k) => {
    const base = SAMPLE[k % SAMPLE.length];
    const round = Math.floor(k / SAMPLE.length);
    return round ? { ...base, hue: (base.hue + round * 0.013) % 0.2, name: `${base.name}${round + 1}` } : base;
  });
  const clusterCount = samples.reduce((sum, galaxy) => sum + galaxy.clusters.length, 0);
  let index = 0;
  const galaxies: BrainGalaxy[] = samples.map((sample, g) => ({
    clusters: sample.clusters.map((name, c) => {
      const id = `g${g}c${c}`;
      // Uneven on purpose: some topics are crowded, others have a handful of memories.
      const share = (0.3 + random() * 1.7) / clusterCount;
      const count = Math.max(6, Math.round(total * share));
      const memories: BrainMemory[] = Array.from({ length: count }, (_, m) => {
        index += 1;
        const importance = random() ** 2.2;
        return { birth: random(), clusterId: id, id: `${id}m${m}`, importance, ...sampleMemory(name, random) };
      });
      return { galaxyId: `g${g}`, id, memories, name };
    }),
    hue: sample.hue,
    id: `g${g}`,
    name: sample.name,
  }));
  const all = galaxies.flatMap((galaxy) => galaxy.clusters.flatMap((cluster) => cluster.memories));
  const byCluster = new Map<string, BrainMemory[]>();
  for (const memory of all) byCluster.set(memory.clusterId, [...(byCluster.get(memory.clusterId) ?? []), memory]);
  const links: BrainLink[] = [];
  for (const memory of all) {
    const near = byCluster.get(memory.clusterId)!;
    for (let k = 0; k < 2; k += 1) {
      const other = near[Math.floor(random() * near.length)];
      if (other !== memory) links.push({ a: memory.id, b: other.id, strength: random() });
    }
    // A few links reach other topics: these become the streams between regions.
    if (random() < 0.04) {
      const other = all[Math.floor(random() * all.length)];
      if (other.clusterId !== memory.clusterId) links.push({ a: memory.id, b: other.id, strength: random() * 0.6 });
    }
  }
  return { galaxies, links };
}
