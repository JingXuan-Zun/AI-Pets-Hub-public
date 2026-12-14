import { SHAKY_BASIS_WEIGHT } from './memoryDependencies';
import { memoryCheckedAt, memoryLastLiveAt, memoryNotedAt, type MemoryHistory } from './memoryLedger';
import { formatPlanDay, isMemoryPlanPast, isMemoryStateOld, memoryPlanDay } from './memoryTime';
import { MEMORY_SOURCE_WEIGHTS, type MemorySource } from './memorySource';

// Where a memory stands in its life (2026-12-01, step 2). One place decides it, so recall, the
// prompt and the memory window agree:
//   - past plan: its day is over;
//   - old update: "最近 / 现在…" noted over a month ago and not brought up since;
//   - contested: the user said something that contradicts it and a rewrite is waiting for approval;
//   - confirmed: the user approved or corrected it (their own word is the evidence).
// Recall weighs memories by it: contested and outdated ones count less, ones the user keeps
// bringing up a little more. Nothing is hidden or deleted.

export interface MemoryStatus {
  pastPlanDay?: string;
  oldUpdateSince?: string;
  /** Not recalled or mentioned for this many days (fading; permanent memories never fade). */
  fadedDays?: number;
  contested: boolean;
  /** A growth whose premises moved since (memoryDependencies.ts): a memory it grew from was corrected or most are shaky. */
  shakyBasis?: boolean;
  confirmed: boolean;
  mentions: number;
  /** Learned online (12-08): may be wrong, never above what the user said. */
  fromWeb?: boolean;
  /** Not the user's own word (memorySource.ts): she inferred it, another character or a search / plugin said it. */
  source?: Exclude<MemorySource, 'user' | 'web'>;
  sourceName?: string;
}

export const LIFECYCLE_WEIGHTS = {
  contested: 0.7,
  pastPlan: 0.85,
  oldUpdate: 0.85,
  /** Brought up this many times or more. */
  oftenMentioned: 3,
  oftenMentionedBoost: 1.1,
  /** Fading (step 3, like Lingshu's decaying knowledge layer): not recalled for this long → weaker. */
  fadeAfterDays: 90,
  fadeWeight: 0.9,
  fadeMoreAfterDays: 180,
  fadeMoreWeight: 0.8,
  /** Learned online: a little less than what she heard from the user. */
  fromWeb: MEMORY_SOURCE_WEIGHTS.web,
} as const;

/** Memories from online learning are stored as memory-web-… (useWebLearning.ts). */
export function isWebMemoryNodeId(nodeId: string) {
  return nodeId.startsWith('memory-web-');
}

const DAY_MS = 86_400_000;

const day = (ms: number) => { const date = new Date(ms); return `${date.getMonth() + 1}月${date.getDate()}日`; };

export function memoryStatus(input: { text: string; createdAt: number; history?: MemoryHistory; contested?: boolean; now: number; protected?: boolean; fromWeb?: boolean }): MemoryStatus {
  const notedAt = memoryNotedAt(input.history, input.createdAt);
  const planDay = memoryPlanDay(input.text, notedAt);
  const pastPlan = planDay !== null && isMemoryPlanPast(input.text, notedAt, input.now);
  // The user saying "still right" (记忆体检) counts like bringing it up again.
  const lastConfirmedAt = Math.max(input.history?.lastMentionAt ?? 0, memoryCheckedAt(input.history));
  const oldUpdate = !pastPlan && isMemoryStateOld(input.text, notedAt, lastConfirmedAt || undefined, input.now);
  const quietDays = Math.floor((input.now - memoryLastLiveAt(input.history, input.createdAt)) / DAY_MS);
  const faded = !input.protected && quietDays >= LIFECYCLE_WEIGHTS.fadeAfterDays;
  return {
    ...(faded ? { fadedDays: quietDays } : {}),
    confirmed: (input.history?.events.length ?? 0) > 0,
    contested: Boolean(input.contested),
    ...(input.fromWeb ? { fromWeb: true } : {}),
    ...cappedSource(input.history),
    mentions: input.history?.mentions ?? 0,
    ...(pastPlan ? { pastPlanDay: formatPlanDay(planDay!) } : {}),
    ...(oldUpdate ? { oldUpdateSince: day(Math.max(notedAt, lastConfirmedAt)) } : {}),
  };
}

/**
 * The source cap (memorySource.ts): kept while only 自动记住 let it in. The user clicking 记住 on
 * it, or saying it is still right in 记忆体检, makes it their word.
 */
function cappedSource(history: MemoryHistory | undefined): Pick<MemoryStatus, 'source' | 'sourceName'> {
  const source = history?.source;
  if (!source || source === 'user' || source === 'web') return {};
  if (history?.sourceBy === 'user' || memoryCheckedAt(history) > 0) return {};
  return { source, ...(history?.sourceName ? { sourceName: history.sourceName } : {}) };
}

/** How much recall should trust it, relative to a plain memory (1). */
export function recallWeight(status: MemoryStatus) {
  let weight = 1;
  if (status.contested) weight *= LIFECYCLE_WEIGHTS.contested;
  if (status.shakyBasis) weight *= SHAKY_BASIS_WEIGHT;
  if (status.fromWeb) weight *= LIFECYCLE_WEIGHTS.fromWeb;
  if (status.source) weight *= MEMORY_SOURCE_WEIGHTS[status.source];
  if (status.pastPlanDay) weight *= LIFECYCLE_WEIGHTS.pastPlan;
  if (status.oldUpdateSince) weight *= LIFECYCLE_WEIGHTS.oldUpdate;
  if (status.fadedDays !== undefined) weight *= status.fadedDays >= LIFECYCLE_WEIGHTS.fadeMoreAfterDays ? LIFECYCLE_WEIGHTS.fadeMoreWeight : LIFECYCLE_WEIGHTS.fadeWeight;
  if (status.mentions >= LIFECYCLE_WEIGHTS.oftenMentioned) weight *= LIFECYCLE_WEIGHTS.oftenMentionedBoost;
  return weight;
}

/** Reason codes for the prompt (described in plain words by describeInfluenceSource). */
export function lifecycleReasons(status: MemoryStatus) {
  return [
    status.pastPlanDay ? `past-plan:${status.pastPlanDay}` : '',
    status.oldUpdateSince ? `old-update:${status.oldUpdateSince}` : '',
    status.contested ? 'contested' : '',
    status.shakyBasis ? 'shaky-basis' : '',
    status.fromWeb ? 'from-web' : '',
    status.source ? `from-${status.source}${status.source === 'character' && status.sourceName ? `:${status.sourceName}` : ''}` : '',
  ].filter(Boolean);
}
