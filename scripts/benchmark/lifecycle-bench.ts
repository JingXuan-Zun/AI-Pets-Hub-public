/*
 * Memory lifecycle benchmark (12-01, lifecycle step 7). Deterministic, local, no model calls,
 * SYNTHETIC data only (never the user's persona or memories).
 *
 * Half a year of a made-up user's life: memories are noted, the user corrects some, tells how
 * plans went, keeps mentioning some things — and some things quietly change without anyone saying
 * so. Each memory knows when it really stopped being true. At checkpoints she recalls (top 5), and
 * we count:
 *   stale unwarned   recalled memories that are no longer true, given to her as plain fact
 *   false alarms     recalled memories that are still true, but labeled "past / maybe changed"
 *   truth hit        the true, relevant fact reached the top 5
 *   newer first      when old and new versions both come up, the new one ranks higher
 *
 * Variants
 *   none       no lifecycle: corrections and outcomes are added as new memories, nothing labeled or weighed
 *   lifecycle  today's code: conflict + outcome detection rewrite in place, statuses label and weigh
 *
 *   npx.cmd tsx scripts/benchmark/lifecycle-bench.ts [--verbose]
 */
import type { NeuralPersonaEdge, NeuralPersonaGraphSnapshot, NeuralPersonaNode } from '../../src/character-graph/neural-persona';
import { createReadonlyNeuralPersonaGraphStore, DEFAULT_NEURAL_PERSONA_CONFIG } from '../../src/character-graph/neural-persona';
import { findConflictingMemory } from '../../src/neural-memory/memoryConflict';
import { growthBasis, growthBasisVerdict } from '../../src/neural-memory/memoryDependencies';
import { withMemoryEvent, withMemoryMentions, withMemoryRecalls, type MemoryLedger } from '../../src/neural-memory/memoryLedger';
import { lifecycleReasons, memoryStatus, recallWeight, type MemoryStatus } from '../../src/neural-memory/memoryLifecycle';
import { buildLivingNeuralContext, emptyNeuralActivity } from '../../src/neural-memory/neuralActivity';
import { findPlanForOutcome } from '../../src/neural-memory/planOutcome';
import { findSupersededMemory } from '../../src/neural-memory/memorySupersede';

const VERBOSE = process.argv.includes('--verbose');
/** --no-supersede: without the change-in-other-words check (to compare). */
const SUPERSEDE = !process.argv.includes('--no-supersede');
const ROLE = 'bench-lifecycle-role';
const START = new Date(2026, 5, 1).getTime(); // 2026-06-01, local time (plan days are local)
const DAY = 86_400_000;
const at = (day: number, hour = 20) => START + day * DAY + hour * 3_600_000;
const END_OF = (day: number) => START + (day + 1) * DAY;
const FOREVER = Number.POSITIVE_INFINITY;

// ---------------------------------------------------------------- the made-up half year

/** fact = which matter it is about (versions of one matter share it); trueUntil = when it stopped being true. */
interface Memory { id: string; fact: string; day: number; text: string; tags: string[]; trueUntil: number; growthOf?: string[] }

const MEMORIES: Memory[] = [
  { day: 1, fact: 'mango', id: 'mango', tags: ['芒果', '过敏'], text: '他对芒果过敏', trueUntil: FOREVER },
  { day: 2, fact: 'coffee', id: 'coffee', tags: ['咖啡'], text: '他每天早上要喝一杯美式咖啡', trueUntil: at(70) },
  { day: 3, fact: 'cat', id: 'cat', tags: ['团子', '猫'], text: '他养了一只橘猫叫团子', trueUntil: FOREVER },
  { day: 10, fact: 'interview', id: 'interview', tags: ['体检'], text: '他明天要去体检', trueUntil: END_OF(11) },
  { day: 15, fact: 'run', id: 'run', tags: ['跑步'], text: '他每天晚上去跑步', trueUntil: at(80) },
  { day: 20, fact: 'thesis', id: 'thesis', tags: ['论文'], text: '他最近在忙毕业论文', trueUntil: at(60) }, // finished, never told
  { day: 25, fact: 'milktea', id: 'milktea', tags: ['奶茶'], text: '他喜欢喝三分糖的奶茶', trueUntil: FOREVER },
  { day: 30, fact: 'hotpot', id: 'hotpot', tags: ['火锅'], text: '他周六约了朋友吃火锅', trueUntil: END_OF(33) },
  { day: 40, fact: 'run-growth', growthOf: ['run'], id: 'run-growth', tags: ['跑步', '夜跑'], text: '她开始喜欢陪他夜跑', trueUntil: at(80) },
  { day: 50, fact: 'tooth', id: 'tooth', tags: ['牙疼', '看牙'], text: '他最近牙疼，一直拖着不去看牙', trueUntil: at(58) }, // fixed, never told
  { day: 100, fact: 'license', id: 'license', tags: ['驾照', '科目二'], text: '他下周三要考驾照科目二', trueUntil: END_OF(108) },
  { day: 140, fact: 'guitar', id: 'guitar', tags: ['吉他'], text: '他最近在学吉他', trueUntil: FOREVER },
  // Decoys that share words, so recall has to choose.
  { day: 5, fact: 'tea', id: 'tea-shop', tags: ['奶茶', '茶'], text: '他家楼下新开了一家茶饮店', trueUntil: FOREVER },
  { day: 8, fact: 'friend', id: 'friend', tags: ['朋友', '火锅'], text: '他的朋友阿强很爱吃辣', trueUntil: FOREVER },
  { day: 45, fact: 'job', id: 'job', tags: ['工作', '上班'], text: '他在一家游戏公司做策划', trueUntil: at(110) },
];

/** What the user says along the way: a new version of a matter (correction or outcome), or a mention. */
type Event =
  /** named = the memory the judging model would name in "replaces" (used by the +model variant); isNew = a new matter, must not rewrite anything. */
  | { day: number; kind: 'update'; fact: string; text: string; tags: string[]; trueUntil: number; named?: string; isNew?: boolean }
  | { day: number; kind: 'mention'; ids: string[] };

const EVENTS: Event[] = [
  { day: 12, fact: 'interview', kind: 'update', tags: ['体检'], text: '他体检过了，结果都正常', trueUntil: FOREVER },
  { day: 30, ids: ['milktea'], kind: 'mention' },
  { day: 40, ids: ['cat'], kind: 'mention' },
  { day: 60, ids: ['milktea'], kind: 'mention' },
  { day: 70, fact: 'coffee', kind: 'update', tags: ['咖啡', '茶'], text: '他不喝咖啡了，改喝茶', trueUntil: FOREVER },
  { day: 80, fact: 'run', kind: 'update', tags: ['跑步'], text: '他每天晚上不去跑步了', trueUntil: FOREVER },
  { day: 90, ids: ['milktea'], kind: 'mention' },
  { day: 100, ids: ['cat'], kind: 'mention' },
  { day: 120, ids: ['milktea'], kind: 'mention' },
  { day: 110, fact: 'job', kind: 'update', tags: ['工作', '银行'], text: '他换工作了，去了一家银行做柜员', trueUntil: FOREVER, named: 'job' },
  { day: 115, fact: 'friend-cat', kind: 'update', tags: ['猫', '朋友'], text: '他朋友阿强也养了一只猫', trueUntil: FOREVER, isNew: true }, // new fact: must not rewrite 团子
  { day: 160, ids: ['cat'], kind: 'mention' },
];

/** Checkpoints: what the user says, and which matters she should get right. */
const QUERIES: Array<{ day: number; text: string; want: string[] }> = [
  { day: 11, text: '体检准备得怎么样了', want: ['interview'] },
  { day: 13, text: '体检的事', want: ['interview'] },
  { day: 35, text: '上次吃火锅', want: [] },
  { day: 41, text: '团子最近乖不乖', want: ['cat'] },
  { day: 55, text: '牙疼好点没', want: ['tooth'] },
  { day: 75, text: '早上喝咖啡吗', want: ['coffee'] },
  { day: 85, text: '今晚还跑步吗', want: ['run'] },
  { day: 100, text: '论文写得怎么样', want: [] },
  { day: 130, text: '驾照科目二', want: [] },
  { day: 118, text: '团子', want: ['cat'] },
  { day: 120, text: '最近工作忙吗', want: ['job'] },
  { day: 150, text: '吉他练得怎么样', want: ['guitar'] },
  { day: 160, text: '牙疼', want: [] },
  { day: 170, text: '能吃芒果吗', want: ['mango'] },
  { day: 170, text: '奶茶要几分糖', want: ['milktea'] },
  { day: 175, text: '团子', want: ['cat'] },
];

// ---------------------------------------------------------------- one run

interface Live { id: string; fact: string; text: string; tags: string[]; createdAt: number; trueUntil: number; growthOf?: string[] }

function node(memory: Live): NeuralPersonaNode {
  return {
    activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: memory.createdAt, currentActivation: 0, decayRate: 0.02,
    influenceSummary: memory.text, nodeId: memory.id, ownerRoleId: ROLE, plasticity: 0.3, protected: false, schemaVersion: 1,
    scope: 'private', stability: 0.6, status: 'active',
    tags: memory.tags.map((label) => ({ canonicalId: label, label, source: 'user', status: 'active' })) as never,
    type: 'experience', updatedAt: memory.createdAt,
  } as NeuralPersonaNode;
}

interface Outcome { staleRecalled: number; staleUnwarned: number; trueRecalled: number; falseAlarms: number; wanted: number; hits: number; pairs: number; newerFirst: number; detections: string[]; misses: string[] }

function run(lifecycle: boolean, modelNames = false): Outcome {
  const live = new Map<string, Live>();
  let ledger: MemoryLedger = {};
  const out: Outcome = { detections: [], falseAlarms: 0, hits: 0, misses: [], newerFirst: 0, pairs: 0, staleRecalled: 0, staleUnwarned: 0, trueRecalled: 0, wanted: 0 };
  const steps = [
    ...MEMORIES.map((memory) => ({ day: memory.day, order: 0, apply: () => {
      live.set(memory.id, { ...memory, createdAt: at(memory.day) });
      ledger = withMemoryEvent(ledger, memory.id, { at: at(memory.day), kind: 'approved' });
    } })),
    ...EVENTS.map((event) => ({ day: event.day, order: 1, apply: () => {
      const now = at(event.day);
      if (event.kind === 'mention') { ledger = withMemoryMentions(ledger, event.ids, now); return; }
      const notes = [...live.values()].map((memory) => ({ createdAt: memory.createdAt, nodeId: memory.id, text: memory.text }));
      // The real detectors decide whether the new words rewrite an old memory (as approving would).
      const named = modelNames && event.named && live.has(event.named) ? event.named : undefined;
      const target = lifecycle ? (named ?? findConflictingMemory(event.text, notes)?.memory.nodeId ?? findPlanForOutcome(event.text, notes, ledger, now)?.memory.nodeId ?? (SUPERSEDE ? findSupersededMemory(event.text, notes)?.memory.nodeId : undefined)) : undefined;
      if (target) {
        const old = live.get(target)!;
        out.detections.push(`${event.fact}: rewrote ${target}${old.fact === event.fact ? '' : ' (WRONG MATTER)'}${named ? ' (named by model)' : ''}`);
        live.set(target, { ...old, fact: event.fact, tags: [...new Set([...old.tags, ...event.tags])], text: event.text, trueUntil: event.trueUntil });
        ledger = withMemoryEvent(ledger, target, { at: now, from: old.text, kind: 'corrected' });
      } else {
        if (lifecycle) out.detections.push(event.isNew ? `${event.fact}: kept as a new memory (right)` : `${event.fact}: NOT detected, added as a second memory`);
        const id = `${event.fact}@${event.day}`;
        live.set(id, { createdAt: now, fact: event.fact, id, tags: event.tags, text: event.text, trueUntil: event.trueUntil });
        ledger = withMemoryEvent(ledger, id, { at: now, kind: 'approved' });
      }
    } })),
    ...QUERIES.map((query) => ({ day: query.day, order: 2, apply: () => {
      const now = at(query.day, 21);
      const nodes = [...live.values()].map(node);
      const edges: NeuralPersonaEdge[] = [...live.values()].flatMap((memory) => (memory.growthOf ?? []).filter((id) => live.has(id)).map((source) => ({
        confidence: 0.85, createdAt: memory.createdAt, edgeId: `${memory.id}<-${source}`, ownerRoleId: ROLE, relationType: 'supports', schemaVersion: 1,
        sourceNodeId: source, targetNodeId: memory.id, updatedAt: memory.createdAt, weight: 0.7,
      }) as NeuralPersonaEdge));
      const graph = { createdAt: START, edges, graphVersion: 'lifecycle-bench', nodes, roleId: ROLE, schemaVersion: 1 } as unknown as NeuralPersonaGraphSnapshot;
      const built = createReadonlyNeuralPersonaGraphStore(graph, DEFAULT_NEURAL_PERSONA_CONFIG);
      if (!built.valid) throw new Error(`invalid graph: ${JSON.stringify(built.issues.slice(0, 2))}`);
      const store = built.store;
      const plain = (id: string): MemoryStatus | null => { const memory = live.get(id); return memory ? memoryStatus({ createdAt: memory.createdAt, history: ledger[id], now, text: memory.text }) : null; };
      const statusOf = (id: string): MemoryStatus | null => {
        const status = plain(id);
        const memory = live.get(id);
        if (!status || !memory?.growthOf) return status;
        const verdict = growthBasisVerdict(growthBasis({ alive: (other) => live.has(other), edges, growth: { createdAt: memory.createdAt, nodeId: id }, ledger, statusOf: plain }));
        return verdict === 'changed' || verdict === 'weak' ? { ...status, shakyBasis: true } : status;
      };
      const input = { groupIds: [], includePrivate: true, now, query: query.text, requestId: `q${query.day}`, roleId: ROLE, sessionId: 's', subgroupIds: [], turnId: `q${query.day}` };
      const result = buildLivingNeuralContext({
        config: DEFAULT_NEURAL_PERSONA_CONFIG, input: input as never, now, state: emptyNeuralActivity(), store,
        ...(lifecycle ? { seedWeight: (id: string) => { const status = statusOf(id); return status ? recallWeight(status) : 1; } } : {}),
      });
      const picked = result.contribution.influences.map((influence) => influence.nodeId);
      if (lifecycle) ledger = withMemoryRecalls(ledger, picked, now);
      const rows: string[] = [];
      const ranks = new Map<string, Array<{ rank: number; isTrue: boolean }>>();
      picked.forEach((id, rank) => {
        const memory = live.get(id)!;
        const isTrue = now <= memory.trueUntil;
        const status = lifecycle ? statusOf(id) : null;
        const warned = Boolean(status && lifecycleReasons(status).length);
        if (isTrue) { out.trueRecalled += 1; if (warned) out.falseAlarms += 1; } else { out.staleRecalled += 1; if (!warned) out.staleUnwarned += 1; }
        ranks.set(memory.fact, [...(ranks.get(memory.fact) ?? []), { isTrue, rank }]);
        rows.push(`${isTrue ? '✓' : '✗'}${warned ? '⚑' : ' '} ${id}`);
      });
      for (const fact of query.want) {
        out.wanted += 1;
        if (ranks.get(fact)?.some((item) => item.isTrue)) out.hits += 1; else out.misses.push(`d${query.day} ${query.text}: ${fact}`);
      }
      for (const versions of ranks.values()) {
        const truth = versions.find((item) => item.isTrue); const stale = versions.find((item) => !item.isTrue);
        if (truth && stale) { out.pairs += 1; if (truth.rank < stale.rank) out.newerFirst += 1; }
      }
      if (VERBOSE) console.log(`  [${lifecycle ? 'lifecycle' : 'none'}] d${query.day} ${query.text} → ${rows.join(' · ')}`);
    } })),
  ].sort((left, right) => left.day - right.day || left.order - right.order);
  for (const step of steps) step.apply();
  return out;
}

// ---------------------------------------------------------------- report

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '-').padStart(5);
const results = [['none', run(false)], ['lifecycle', run(true)], ['+model', run(true, true)]] as const;
console.log(`lifecycle-bench · ${MEMORIES.length} memories, ${EVENTS.length} events, ${QUERIES.length} checkpoints over 180 days (synthetic)\n`);
console.log('variant      stale unwarned   false alarms   truth hit   newer first');
for (const [name, out] of results) {
  console.log(`${name.padEnd(12)} ${pct(out.staleUnwarned, out.staleRecalled)} (${out.staleUnwarned}/${out.staleRecalled})    ${pct(out.falseAlarms, out.trueRecalled)} (${out.falseAlarms}/${out.trueRecalled})   ${pct(out.hits, out.wanted)} (${out.hits}/${out.wanted})   ${pct(out.newerFirst, out.pairs)} (${out.newerFirst}/${out.pairs})`);
}
const life = results[1][1];
console.log(`\ndetections (rules only): ${life.detections.join(' | ')}`);
console.log('+model = the judging model also names the memory it replaces ("replaces" index), checked against her memories');
for (const [name, out] of results) if (out.misses.length) console.log(`${name} missed: ${out.misses.join(' | ')}`);
