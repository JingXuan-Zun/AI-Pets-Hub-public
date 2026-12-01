/*
 * Recall benchmark for the knowledge-memory (知识记忆人格) chat.
 *
 * Deterministic, local, no model calls, SYNTHETIC data only (never the user's
 * persona or memories). Runs scripted multi-turn dialogues against a made-up
 * character graph and measures whether the right memories reach the top 5.
 *
 *   npx.cmd tsx scripts/benchmark/recall-bench.ts                 # all variants
 *   npx.cmd tsx scripts/benchmark/recall-bench.ts --variant baseline
 *   npx.cmd tsx scripts/benchmark/recall-bench.ts --root <checkout> # use another checkout's src/
 *   npx.cmd tsx scripts/benchmark/recall-bench.ts --verbose        # per-turn misses
 *
 * Variants
 *   baseline  each turn alone through buildNeuralContextContribution (today's recall)
 *   living    src/neural-memory/neuralActivity.ts (feat/living-brain): carries a
 *             NeuralActivityState across turns and dialogues; skipped when absent.
 *
 * Results JSON: <temp folder>/recall-bench/results-<variant>.json (or --out <folder>)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- CLI

const argv = process.argv.slice(2);
const argValue = (name: string) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const ROOT = path.resolve(argValue('--root') ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
const ONLY_VARIANT = argValue('--variant');
const VERBOSE = argv.includes('--verbose');
/** --set name=value (repeatable): override a LIVING_BRAIN constant for this run only. */
const OVERRIDES = argv.flatMap((arg, index) => (argv[index - 1] === '--set' ? [arg] : []))
  .map((pair) => { const [key, value] = pair.split('='); return [key, Number(value)] as const; });
const TAG = argValue('--tag');
/** --note-top N: only the N strongest recalled memories are noted (charge + Hebb). Experiment knob. */
/** --carry-prev: experiment — also note the previous turn's noted memories (cross-turn Hebb) when < 10 min ago. */
const CARRY_PREV = argv.includes('--carry-prev');
/** --no-sequence: without the module's cross-turn wiring (to compare). */
const NO_SEQUENCE = argv.includes('--no-sequence');
const NOTE_TOP = argValue('--note-top') ? Number(argValue('--note-top')) : undefined;
const OUT_DIR = argValue('--out') ?? path.join(os.tmpdir(), 'recall-bench');

const ROLE = 'bench-synthetic-role';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BASE_TIME = Date.UTC(2026, 11, 1, 12, 0, 0); // fixed clock → deterministic
const TURN_STEP = 2 * MINUTE;
const DIALOGUE_GAP = 9 * HOUR;
const TOP_K = 5;

// ---------------------------------------------------------------- synthetic graph

/** [id, topic, content, tags] — all made up for the benchmark. */
const MEMORIES: Array<[string, string, string, string[]]> = [
  ['work.overtime', '工作', '他最近项目上线经常加班到深夜', ['加班']],
  ['work.boss', '工作', '他的领导姓王，开会很爱拖堂', ['领导']],
  ['work.deadline', '工作', '他们组的上线截止日期是月底', ['上线']],
  ['work.colleague', '工作', '他和同事小李关系很好，常一起吃午饭', ['同事']],
  ['work.commute', '工作', '他通勤要坐四十分钟地铁', ['通勤']],
  ['work.promotion', '工作', '他在争取年底升职', ['升职']],
  ['work.resign', '工作', '他曾经考虑过辞职换工作', ['辞职']],
  ['work.meeting', '工作', '他讨厌周一早上的例会', ['例会']],
  ['work.laptop', '工作', '公司发的电脑很卡', ['电脑']],
  ['game.lol', '游戏', '他玩英雄联盟主玩辅助位', ['英雄联盟']],
  ['game.rank', '游戏', '他这赛季想冲上钻石段位', ['段位']],
  ['game.brother', '游戏', '他周末会和弟弟一起开黑', ['开黑']],
  ['game.newgame', '游戏', '他在等一款新出的开放世界游戏', ['新游戏']],
  ['game.keyboard', '游戏', '他买了新的机械键盘，青轴很吵', ['键盘']],
  ['game.lose', '游戏', '连输的时候他会很烦躁，需要安慰', ['连输']],
  ['game.night', '游戏', '他打游戏常常熬夜到两点', ['熬夜']],
  ['family.mom', '家人', '他妈妈住在老家，每周日视频通话', ['妈妈']],
  ['family.dad', '家人', '他爸爸血压偏高，在吃降压药', ['爸爸']],
  ['family.brother', '家人', '他弟弟刚上大学，读计算机专业', ['弟弟']],
  ['family.grandma', '家人', '他奶奶八十岁生日在下个月', ['奶奶']],
  ['family.move', '家人', '他们家去年刚搬了新房子', ['搬家']],
  ['family.cook', '家人', '妈妈做的红烧肉是他最想念的味道', ['红烧肉']],
  ['family.call', '家人', '他每次和爸爸打电话都说不了几句', ['打电话']],
  ['food.cilantro', '饮食', '他不吃辣椒', ['辣椒']],
  ['food.spicy', '饮食', '他很能吃辣，最爱重庆火锅', ['吃辣']],
  ['food.coffee', '饮食', '他每天早上要喝一杯美式咖啡', ['咖啡']],
  ['food.milktea', '饮食', '他喜欢喝三分糖的奶茶', ['奶茶']],
  ['food.breakfast', '饮食', '他经常不吃早饭', ['早饭']],
  ['food.takeout', '饮食', '他加班时总点外卖', ['外卖']],
  ['food.allergy', '饮食', '他对芒果过敏', ['芒果']],
  ['food.noodle', '饮食', '他最爱楼下那家牛肉面', ['牛肉面']],
  ['promise.movie', '约定', '约好这周六陪他看那部科幻电影', ['电影']],
  ['promise.sleep', '约定', '他答应过十二点前睡觉', ['早睡']],
  ['promise.run', '约定', '约定每天晚上一起去跑步打卡', ['跑步']],
  ['promise.birthday', '约定', '他说生日那天要带蛋糕来', ['蛋糕']],
  ['promise.trip', '约定', '约好明年春天去京都旅行', ['京都']],
  ['promise.nosmoke', '约定', '他答应戒烟，已经坚持了两周', ['戒烟']],
  ['promise.diary', '约定', '约好每天睡前聊聊今天的事', ['睡前']],
  ['health.stomach', '健康', '他有胃病，饿久了会胃疼', ['胃疼']],
  ['health.insomnia', '健康', '他压力大时会失眠', ['失眠']],
  ['health.back', '健康', '他久坐导致腰疼', ['腰疼']],
  ['health.eyes', '健康', '他近视六百度，眼睛干涩', ['近视']],
  ['health.gym', '健康', '他办了健身卡但很少去', ['健身']],
  ['health.cold', '健康', '他上周感冒了，嗓子还哑', ['感冒']],
  ['health.checkup', '健康', '他体检查出轻度脂肪肝', ['体检']],
  ['health.dentist', '健康', '他牙疼一直拖着不去看牙', ['牙疼']],
  ['pet.cat', '宠物', '他养了一只橘猫叫团子', ['团子']],
  ['pet.catfood', '宠物', '团子只吃一种进口猫粮', ['猫粮']],
  ['pet.vet', '宠物', '团子下周要去打疫苗', ['疫苗']],
  ['pet.sofa', '宠物', '团子喜欢抓沙发', ['沙发']],
  ['pet.dogwish', '宠物', '他小时候想养狗但被家里拒绝', ['养狗']],
  ['pet.fat', '宠物', '团子太胖了，兽医让它减肥', ['减肥']],
  ['pet.toy', '宠物', '团子最爱逗猫棒', ['逗猫棒']],
  ['study.japanese', '学习', '他在自学日语，准备考N2', ['日语']],
  ['study.drawing', '学习', '他每天练一小时板绘', ['板绘']],
  ['study.book', '学习', '他在读三体第二部', ['三体']],
  ['study.course', '学习', '他报了一个网上的编程课', ['编程']],
  ['study.exam', '学习', 'N2考试在十二月初', ['考试']],
  ['study.teacher', '学习', '他觉得日语老师讲得太快', ['老师']],
  ['study.library', '学习', '他周末常去图书馆', ['图书馆']],
];

/** Hand-made links inside topics; inhibits = the source suppresses the target. */
const LINKS: Array<[string, string, 'associated-with' | 'inhibits']> = [
  ['work.overtime', 'work.deadline', 'associated-with'],
  ['work.boss', 'work.meeting', 'associated-with'],
  ['game.lol', 'game.rank', 'associated-with'],
  ['game.lol', 'game.lose', 'associated-with'],
  ['family.dad', 'family.call', 'associated-with'],
  ['food.coffee', 'food.breakfast', 'associated-with'],
  ['promise.sleep', 'promise.diary', 'associated-with'],
  ['health.gym', 'health.checkup', 'associated-with'],
  ['pet.cat', 'pet.catfood', 'associated-with'],
  ['pet.vet', 'pet.fat', 'associated-with'],
  ['study.japanese', 'study.exam', 'associated-with'],
  ['study.japanese', 'study.teacher', 'associated-with'],
  ['promise.sleep', 'game.night', 'inhibits'],
  ['health.stomach', 'food.spicy', 'inhibits'],
];

/** Pairs that are sensible together though no turn expects both (content links them). */
const SENSIBLE_EXTRA: Array<[string, string]> = [
  ['food.takeout', 'work.overtime'], // "他加班时总点外卖"
  ['game.lose', 'game.rank'],
];

const TOPIC_OF = new Map(MEMORIES.map(([id, topic]) => [id, topic]));

function buildGraph() {
  const nodes = MEMORIES.map(([nodeId, , content, tags]) => ({
    activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: BASE_TIME - 30 * 24 * HOUR,
    currentActivation: 0, decayRate: 0.02, influenceSummary: content, nodeId, ownerRoleId: ROLE,
    plasticity: 0.3, protected: false, schemaVersion: 1, scope: 'private', stability: 0.6,
    status: 'active',
    tags: tags.map((label) => ({ canonicalId: label, label, source: 'user', status: 'active' })),
    type: nodeId.startsWith('promise.') ? 'relationship-influence' : 'experience',
    updatedAt: BASE_TIME - 30 * 24 * HOUR,
  }));
  const edges = LINKS.map(([sourceNodeId, targetNodeId, relationType], index) => ({
    confidence: 0.9, createdAt: BASE_TIME - 30 * 24 * HOUR, edgeId: `bench-edge-${index}`,
    ownerRoleId: ROLE, relationType, schemaVersion: 1, sourceNodeId, targetNodeId,
    updatedAt: BASE_TIME - 30 * 24 * HOUR, weight: 0.85,
  }));
  return { createdAt: BASE_TIME - 30 * 24 * HOUR, edges, graphVersion: 'bench-graph.r1', nodes, roleId: ROLE, schemaVersion: 1 };
}

// ---------------------------------------------------------------- dialogues

/**
 * kind:  kw = names the memory · follow = no keyword, only the conversation so far
 *        makes it relevant · assoc = names one memory, expects its habitual partner too.
 * switch: first turn of a new topic. Stale is measured two turns after a switch.
 */
type TurnKind = 'kw' | 'follow' | 'assoc';
interface Turn { expect: string[]; kind: TurnKind; partner?: string[]; switch?: boolean; text: string }
interface Dialogue { id: string; turns: Turn[] }

const t = (text: string, expect: string[], kind: TurnKind = 'kw', isSwitch = false): Turn => (
  { expect, kind, switch: isSwitch || undefined, text }
);
/** Associative turn: `named` is in the text, `partner` only comes with it by habit. */
const assoc = (text: string, named: string[], partner: string[], isSwitch = false): Turn => (
  { expect: [...named, ...partner], kind: 'assoc', partner, switch: isSwitch || undefined, text }
);

const DIALOGUES: Dialogue[] = [
  { id: 'd1-overtime-cat', turns: [
    t('今天又加班到十一点，项目快上线了', ['work.overtime', 'work.deadline']),
    t('唉，真的好累啊', ['work.overtime'], 'follow'),
    t('加班的时候胃疼又犯了', ['work.overtime', 'health.stomach']),
    t('你还记得我刚才说的那个吗', ['health.stomach', 'work.overtime'], 'follow'),
    t('晚饭只点了个外卖凑合', ['food.takeout']),
    t('回家团子一直在抓沙发', ['pet.sofa', 'pet.cat'], 'kw', true),
    t('它是不是太无聊了', ['pet.sofa'], 'follow'),
    t('要不给它买个新的逗猫棒', ['pet.toy']),
  ] },
  { id: 'd2-game-japanese', turns: [
    t('今晚和弟弟一起开黑打英雄联盟', ['game.brother', 'family.brother', 'game.lol']),
    t('他玩得比我还菜哈哈', ['family.brother', 'game.brother'], 'follow'),
    t('连输了五把，好烦躁', ['game.lose']),
    t('那后来呢？你觉得我该继续冲分吗', ['game.rank'], 'follow'),
    t('这赛季钻石段位怕是悬了', ['game.rank']),
    t('算了不打了，去背日语单词', ['study.japanese'], 'kw', true),
    t('N2考试还有一个月', ['study.exam', 'study.japanese']),
    t('老师上课讲得太快跟不上', ['study.teacher']),
  ] },
  { id: 'd3-coffee-trip', turns: [
    t('早上又没吃早饭，只喝了杯美式咖啡', ['food.breakfast', 'food.coffee']),
    t('昨晚失眠了，三点才睡着', ['health.insomnia', 'food.coffee']),
    t('是不是咖啡喝多了', ['food.coffee', 'health.insomnia']),
    t('你还记得我刚才说的那个吗', ['health.insomnia', 'food.coffee'], 'follow'),
    t('说好的十二点前睡觉又没做到', ['promise.sleep']),
    t('对了，明年春天去京都的事你还记得吗', ['promise.trip'], 'kw', true),
    t('我得赶紧把日语学好', ['study.japanese', 'promise.trip']),
    t('到时候我来当翻译', ['study.japanese', 'promise.trip'], 'follow'),
  ] },
  { id: 'd4-family-health', turns: [
    t('周日和妈妈视频了', ['family.mom']),
    t('她又念叨我少吃外卖', ['food.takeout', 'family.mom']),
    t('好想吃她做的红烧肉', ['family.cook']),
    t('说起来就馋', ['family.cook'], 'follow'),
    t('弟弟刚上大学，周末还约我开黑', ['family.brother', 'game.brother']),
    t('他读计算机，以后可以帮我修电脑', ['family.brother']),
    t('这周腰疼得厉害，坐不住', ['health.back'], 'kw', true),
    t('办的健身卡一次都没去', ['health.gym']),
    t('要不周末去试试', ['health.gym'], 'follow'),
  ] },
  { id: 'd5-meeting-vet', turns: [
    t('领导又拖堂开会，烦死了', ['work.boss', 'work.meeting']),
    t('周一例会开了两个小时', ['work.meeting']),
    t('今晚还得加班赶进度', ['work.overtime', 'work.deadline']),
    t('晚上胃疼又犯了', ['health.stomach', 'work.overtime']),
    t('你还记得我刚才说的那个吗', ['health.stomach', 'work.overtime'], 'follow'),
    t('其实有点想辞职了', ['work.resign']),
    t('团子下周要打疫苗', ['pet.vet'], 'kw', true),
    t('兽医说它太胖了', ['pet.fat', 'pet.vet']),
    t('得让它少吃点', ['pet.fat', 'pet.catfood'], 'follow'),
  ] },
  { id: 'd6-sleepless-game', turns: [
    t('今天下午又喝了两杯咖啡', ['food.coffee']),
    t('结果到现在都睡不着', ['health.insomnia', 'food.coffee'], 'follow'),
    t('失眠真的好痛苦', ['health.insomnia']),
    t('答应你的十二点前睡觉又要食言了', ['promise.sleep']),
    t('睡前要不聊聊今天的事', ['promise.diary']),
    t('反正睡不着，打两把游戏吧，又要熬夜了', ['game.night'], 'kw', true),
    t('新机械键盘打字好吵', ['game.keyboard']),
    t('等的那款开放世界游戏下周就出了', ['game.newgame']),
  ] },
  { id: 'd7-assoc-overtime-coffee', turns: [
    assoc('这周又要连续加班了', ['work.overtime'], ['health.stomach']),
    t('记得提醒我按时吃饭', ['health.stomach'], 'follow'),
    t('同事小李说陪我一起吃午饭', ['work.colleague']),
    assoc('下午困得要命，再来杯咖啡', ['food.coffee'], ['health.insomnia']),
    t('你还记得我刚才说的那个吗', ['food.coffee'], 'follow'),
    t('晚上还要练一小时板绘', ['study.drawing'], 'kw', true),
    t('最近画手总是画不好', ['study.drawing'], 'follow'),
    t('周末去图书馆画吧', ['study.library']),
  ] },
  { id: 'd8-assoc-brother-trip', turns: [
    assoc('弟弟放假回来了', ['family.brother'], ['game.brother']),
    t('我们打算一起冲钻石', ['game.rank', 'game.brother']),
    t('他还是只会玩辅助', ['game.lol']),
    assoc('日语N2报名截止了吗', ['study.japanese', 'study.exam'], ['promise.trip'], true),
    t('考完就能安心去旅行了', ['promise.trip']),
    t('你还记得我们约好的那个吗', ['promise.trip'], 'follow'),
    t('饿了，去楼下吃牛肉面', ['food.noodle'], 'kw', true),
    t('记得别放辣椒', ['food.cilantro']),
    t('再加点辣', ['food.spicy'], 'follow'),
  ] },
];

// ---------------------------------------------------------------- ground-truth pairs

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function groundTruthPairs() {
  const dialoguesByPair = new Map<string, Set<string>>();
  for (const dialogue of DIALOGUES) {
    for (const turn of dialogue.turns) {
      const ids = [...new Set(turn.expect)];
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const key = pairKey(ids[i], ids[j]);
          const set = dialoguesByPair.get(key) ?? new Set<string>();
          set.add(dialogue.id); dialoguesByPair.set(key, set);
        }
      }
    }
  }
  const handLinked = new Set(LINKS.map(([a, b]) => pairKey(a, b)));
  /** Pairs that come up together in ≥2 dialogues: a good Hebb rule should learn these. */
  const recurring = [...dialoguesByPair].filter(([, set]) => set.size >= 2).map(([key]) => key).sort();
  /** Pairs that are ever relevant together: a learned link outside this set is nonsense. */
  const sensible = new Set([...dialoguesByPair.keys(), ...handLinked, ...SENSIBLE_EXTRA.map(([x, y]) => pairKey(x, y))]);
  return { handLinked, recurring, sensible };
}

// ---------------------------------------------------------------- module loading

type AnyFn = (...args: any[]) => any;
interface Modules {
  buildNeuralContextContribution: AnyFn;
  createReadonlyNeuralPersonaGraphStore: AnyFn;
  config: any;
  living: null | { mod: Record<string, any>; path: string };
  livingNote?: string;
}

async function importTs(file: string) {
  return import(pathToFileURL(file).href);
}

async function loadModules(): Promise<Modules> {
  const neural = await importTs(path.join(ROOT, 'src/character-graph/neural-persona/index.ts'));
  const livingPath = path.join(ROOT, 'src/neural-memory/neuralActivity.ts');
  let living: Modules['living'] = null;
  let livingNote: string | undefined;
  if (fs.existsSync(livingPath)) {
    try {
      const mod = await importTs(livingPath);
      const missing = ['emptyNeuralActivity', 'noteNeuralRecall', 'buildLivingNeuralContext']
        .filter((name) => typeof mod[name] !== 'function');
      if (missing.length) livingNote = `neuralActivity.ts lacks ${missing.join(', ')}`;
      else living = { mod, path: livingPath };
    } catch (error) {
      livingNote = `neuralActivity.ts failed to load: ${error instanceof Error ? error.message : String(error)}`;
    }
  } else {
    livingNote = 'src/neural-memory/neuralActivity.ts not found (feat/living-brain not here yet)';
  }
  return {
    buildNeuralContextContribution: neural.buildNeuralContextContribution,
    config: neural.DEFAULT_NEURAL_PERSONA_CONFIG,
    createReadonlyNeuralPersonaGraphStore: neural.createReadonlyNeuralPersonaGraphStore,
    living,
    livingNote,
  };
}

// ---------------------------------------------------------------- variants

interface Recaller {
  /** Called once per turn; returns ranked selected node ids. */
  recall(input: any, now: number): string[];
  /** Pairs the variant learned (Hebb). Undefined = the variant doesn't learn links. */
  learnedLinks?(): Array<{ key: string; weight: number }>;
  stateSummary?(): unknown;
}

function makeInput(text: string, requestId: string, now: number) {
  return {
    groupIds: [], includePrivate: true, now, query: text, requestId, roleId: ROLE,
    sessionId: `single:${ROLE}`, subgroupIds: [], turnId: requestId,
  };
}

const selectedIds = (result: any): string[] => (
  result?.trace?.selectedNodeIds
  ?? result?.contribution?.influences?.map((influence: any) => influence.nodeId)
  ?? []
);

function baselineRecaller(m: Modules, store: any): Recaller {
  return {
    recall: (input) => selectedIds(m.buildNeuralContextContribution({ config: m.config, input, store })),
  };
}

/**
 * Pulls pair weights out of whatever shape NeuralActivityState has. Prefers an
 * explicit exported helper; otherwise looks for {a,b,weight}-like records or
 * "x|y"-keyed maps anywhere in the state.
 */
function extractLinks(mod: Record<string, any>, state: any): Array<{ key: string; weight: number }> {
  for (const name of ['listLearnedLinks', 'learnedLinks', 'listNeuralLinks', 'neuralActivityLinks']) {
    if (typeof mod[name] === 'function') return normaliseLinks(mod[name](state));
  }
  const found: Array<{ key: string; weight: number }> = [];
  const visit = (value: any, depth: number) => {
    if (!value || depth > 4) return;
    if (value instanceof Map) { visit(Object.fromEntries(value), depth); return; }
    if (Array.isArray(value)) {
      const links = normaliseLinks(value);
      if (links.length) found.push(...links);
      else value.forEach((item) => visit(item, depth + 1));
      return;
    }
    if (typeof value !== 'object') return;
    const keys = Object.keys(value);
    const pairKeyed = keys.filter((key) => /[|:>~,]/u.test(key) && splitPair(key));
    if (pairKeyed.length && pairKeyed.length === keys.length) {
      for (const key of keys) {
        const raw = value[key];
        const weight = typeof raw === 'number' ? raw : Number(raw?.weight ?? raw?.strength ?? raw?.w);
        const [a, b] = splitPair(key)!;
        if (Number.isFinite(weight)) found.push({ key: pairKey(a, b), weight });
      }
      return;
    }
    keys.forEach((key) => visit(value[key], depth + 1));
  };
  visit(state, 0);
  const best = new Map<string, number>();
  found.forEach(({ key, weight }) => best.set(key, Math.max(best.get(key) ?? -Infinity, weight)));
  return [...best].map(([key, weight]) => ({ key, weight }));
}

function splitPair(key: string): [string, string] | null {
  for (const separator of ['|', '::', '->', '>', '~', ',', ':']) {
    const parts = key.split(separator);
    if (parts.length === 2 && TOPIC_OF.has(parts[0]) && TOPIC_OF.has(parts[1])) return [parts[0], parts[1]];
  }
  return null;
}

function normaliseLinks(list: any): Array<{ key: string; weight: number }> {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const a = item?.a ?? item?.sourceNodeId ?? item?.from ?? item?.nodeA ?? item?.[0];
    const b = item?.b ?? item?.targetNodeId ?? item?.to ?? item?.nodeB ?? item?.[1];
    const weight = Number(item?.weight ?? item?.strength ?? item?.w ?? item?.[2]);
    if (typeof a !== 'string' || typeof b !== 'string' || !TOPIC_OF.has(a) || !TOPIC_OF.has(b)) return [];
    return Number.isFinite(weight) ? [{ key: pairKey(a, b), weight }] : [];
  });
}

function livingRecaller(m: Modules, store: any): Recaller {
  const mod = m.living!.mod;
  let state = mod.emptyNeuralActivity();
  let lastNow = BASE_TIME;
  let prevNoted: { at: number; ids: string[] } = { at: -Infinity, ids: [] };
  return {
    recall: (input, now) => {
      lastNow = now;
      const result = mod.buildLivingNeuralContext({ config: m.config, input, now, state, store });
      const ids = selectedIds(result);
      // What gets noted: the module's own choice (recallToNote) when exported, like the chat does.
      const toNote: string[] = NOTE_TOP ? ids.slice(0, NOTE_TOP)
        : typeof mod.recallToNote === 'function' ? mod.recallToNote(result) : ids;
      const noted = CARRY_PREV && now - prevNoted.at < 10 * MINUTE ? [...new Set([...toNote, ...prevNoted.ids])] : toNote;
      prevNoted = { at: now, ids: toNote };
      // Cross-turn wiring (12-01) when the module has it: the user's own mentions this turn.
      const direct = typeof mod.directRecalls === 'function' && !NO_SEQUENCE ? mod.directRecalls(result) : undefined;
      const next = mod.noteNeuralRecall(state, noted, now, direct);
      if (next !== undefined) state = next; // also works if it mutates in place
      return ids;
    },
    learnedLinks: () => {
      // Preferred: the module's own decayed weight and "counts as learned" threshold.
      if (typeof mod.learnedWeight === 'function' && mod.LIVING_BRAIN?.learnedLinkMin !== undefined && state?.links) {
        return Object.keys(state.links)
          .map((key) => ({ key, weight: mod.learnedWeight(state, key, lastNow) as number }))
          .filter((link) => link.weight >= mod.LIVING_BRAIN.learnedLinkMin);
      }
      return extractLinks(mod, state);
    },
    stateSummary: () => {
      try { return JSON.parse(JSON.stringify(state)); } catch { return null; }
    },
  };
}

// ---------------------------------------------------------------- run + metrics

interface TurnResult {
  dialogue: string; expect: string[]; hit: boolean; index: number; kind: TurnKind; partnerHit?: boolean;
  recall: number; selected: string[]; stale?: { prevIds: string[]; staleIds: string[] }; text: string;
}

function runVariant(recaller: Recaller) {
  const turns: TurnResult[] = [];
  DIALOGUES.forEach((dialogue, dialogueIndex) => {
    const start = BASE_TIME + dialogueIndex * DIALOGUE_GAP;
    let segmentIds: string[] = [];
    let prevSegmentIds: string[] = [];
    let turnsSinceSwitch = -1;
    dialogue.turns.forEach((turn, index) => {
      const now = start + index * TURN_STEP;
      if (turn.switch) { prevSegmentIds = segmentIds; segmentIds = []; turnsSinceSwitch = 0; }
      else if (turnsSinceSwitch >= 0) turnsSinceSwitch += 1;
      const selected = recaller.recall(makeInput(turn.text, `${dialogue.id}.${index}`, now), now).slice(0, TOP_K);
      const found = turn.expect.filter((id) => selected.includes(id));
      const result: TurnResult = {
        dialogue: dialogue.id, expect: turn.expect, hit: found.length > 0, index, kind: turn.kind,
        recall: found.length / turn.expect.length, selected, text: turn.text,
      };
      if (turn.partner) result.partnerHit = turn.partner.some((id) => selected.includes(id));
      if (turnsSinceSwitch === 2) {
        const prev = [...new Set(prevSegmentIds)].filter((id) => !turn.expect.includes(id));
        result.stale = { prevIds: prev, staleIds: selected.filter((id) => prev.includes(id)) };
      }
      segmentIds.push(...turn.expect);
      turns.push(result);
    });
  });
  return turns;
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN);

function summarise(turns: TurnResult[], recaller: Recaller) {
  const group = (filter: (turn: TurnResult) => boolean) => {
    const picked = turns.filter(filter);
    return { hitAt5: mean(picked.map((turn) => (turn.hit ? 1 : 0))), recallAt5: mean(picked.map((turn) => turn.recall)), turns: picked.length };
  };
  const staleTurns = turns.filter((turn) => turn.stale);
  const metrics: Record<string, any> = {
    all: group(() => true),
    keyword: group((turn) => turn.kind === 'kw'),
    followUp: group((turn) => turn.kind === 'follow'),
    /** assoc turns scored on the unnamed partner memory only */
    associative: {
      hitAt5: mean(turns.filter((turn) => turn.kind === 'assoc').map((turn) => (turn.partnerHit ? 1 : 0))),
      turns: turns.filter((turn) => turn.kind === 'assoc').length,
    },
    stale: {
      checks: staleTurns.length,
      /** share of switch checks with ≥1 old-topic memory in the top 5 */
      turnsWithStale: mean(staleTurns.map((turn) => (turn.stale!.staleIds.length ? 1 : 0))),
      /** average share of the top 5 taken by old-topic memories */
      slotShare: mean(staleTurns.map((turn) => turn.stale!.staleIds.length / TOP_K)),
    },
  };
  if (recaller.learnedLinks) {
    const truth = groundTruthPairs();
    const learned = recaller.learnedLinks().filter((link) => link.weight > 0)
      .sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
    const learnedKeys = new Set(learned.map((link) => link.key));
    const sensible = learned.filter((link) => truth.sensible.has(link.key));
    const nonsense = learned.filter((link) => !truth.sensible.has(link.key));
    const recurringFound = truth.recurring.filter((key) => learnedKeys.has(key));
    metrics.links = {
      learned: learned.length,
      precision: learned.length ? sensible.length / learned.length : NaN,
      recall: truth.recurring.length ? recurringFound.length / truth.recurring.length : NaN,
      recurringPairs: truth.recurring,
      recurringMissed: truth.recurring.filter((key) => !learnedKeys.has(key)),
      crossTopicNonsense: nonsense.filter((link) => {
        const [a, b] = link.key.split('|');
        return TOPIC_OF.get(a) !== TOPIC_OF.get(b);
      }).length,
      top: learned.slice(0, 15),
      nonsenseTop: nonsense.slice(0, 10),
    };
  }
  return metrics;
}

const pct = (value: number) => (Number.isFinite(value) ? `${(value * 100).toFixed(0)}%`.padStart(5) : '   - ');

function printTable(rows: Array<{ name: string; metrics: Record<string, any> }>) {
  const header = ['variant', 'hit@5 all', 'rec@5 all', 'hit kw', 'hit follow', 'partner', 'stale turns', 'stale slots', 'link P', 'link R', 'links'];
  console.log(header.map((cell, index) => (index ? cell.padStart(12) : cell.padEnd(14))).join(''));
  for (const { name, metrics } of rows) {
    const cells = [
      pct(metrics.all.hitAt5), pct(metrics.all.recallAt5), pct(metrics.keyword.hitAt5),
      pct(metrics.followUp.hitAt5), pct(metrics.associative.hitAt5),
      pct(metrics.stale.turnsWithStale), pct(metrics.stale.slotShare),
      pct(metrics.links?.precision ?? NaN), pct(metrics.links?.recall ?? NaN),
      metrics.links ? String(metrics.links.learned) : '-',
    ];
    console.log(name.padEnd(14) + cells.map((cell) => cell.padStart(12)).join(''));
  }
  const first = rows[0]?.metrics;
  if (first) {
    console.log(`turns: ${first.all.turns} (kw ${first.keyword.turns}, follow ${first.followUp.turns}, assoc ${first.associative.turns}), stale checks: ${first.stale.checks}, top ${TOP_K}`);
  }
}

async function main() {
  const m = await loadModules();
  const graph = buildGraph();
  const built = m.createReadonlyNeuralPersonaGraphStore(graph, m.config);
  if (!built.valid) {
    console.error('synthetic graph invalid:', JSON.stringify(built.issues));
    process.exit(1);
  }
  console.log(`recall-bench · root ${ROOT}`);
  console.log(`synthetic graph: ${graph.nodes.length} memories, ${graph.edges.length} links, ${new Set(TOPIC_OF.values()).size} topics; ${DIALOGUES.length} dialogues`);

  const variants: Array<{ name: string; make: () => Recaller }> = [
    { name: 'baseline', make: () => baselineRecaller(m, built.store) },
  ];
  if (m.living) {
    const constants = m.living.mod.LIVING_BRAIN;
    for (const [key, value] of OVERRIDES) {
      if (!constants || !(key in constants) || !Number.isFinite(value)) throw new Error(`--set ${key}: unknown or not a number`);
      constants[key] = value;
    }
    if (OVERRIDES.length) console.log(`LIVING_BRAIN overrides: ${OVERRIDES.map(([k, v]) => `${k}=${v}`).join(', ')}`);
    variants.push({ name: TAG ? `living-${TAG}` : 'living', make: () => livingRecaller(m, built.store) });
  }
  else if (!ONLY_VARIANT || ONLY_VARIANT === 'living') console.log(`living: skipped — ${m.livingNote}`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rows: Array<{ name: string; metrics: Record<string, any> }> = [];
  for (const variant of variants.filter((v) => !ONLY_VARIANT || v.name === ONLY_VARIANT)) {
    const recaller = variant.make();
    const turns = runVariant(recaller);
    const metrics = summarise(turns, recaller);
    rows.push({ name: variant.name, metrics });
    const file = path.join(OUT_DIR, `results-${variant.name}.json`);
    fs.writeFileSync(file, JSON.stringify({
      generatedAt: new Date().toISOString(), metrics, root: ROOT, turns, variant: variant.name,
      state: recaller.stateSummary?.() ?? undefined,
    }, null, 2));
    if (VERBOSE) {
      console.log(`\n[${variant.name}] misses / stale:`);
      for (const turn of turns) {
        if (turn.recall < 1 || turn.stale?.staleIds.length) {
          const stale = turn.stale?.staleIds.length ? `  STALE ${turn.stale.staleIds.join(',')}` : '';
          console.log(`  ${turn.dialogue}#${turn.index} ${turn.kind.padEnd(6)} want ${turn.expect.join(',')} got ${turn.selected.join(',') || '∅'}${stale}`);
        }
      }
      if (metrics.links) {
        console.log(`  links top: ${metrics.links.top.map((l: any) => `${l.key}=${l.weight.toFixed(2)}`).join('  ')}`);
        console.log(`  recurring missed: ${metrics.links.recurringMissed.join('  ') || 'none'}`);
        console.log(`  nonsense top: ${metrics.links.nonsenseTop.map((l: any) => `${l.key}=${l.weight.toFixed(2)}`).join('  ') || 'none'}`);
      }
    }
  }
  console.log('');
  printTable(rows);
  console.log(`JSON → ${OUT_DIR}/results-<variant>.json`);
}

main().catch((error) => { console.error(error); process.exit(1); });
