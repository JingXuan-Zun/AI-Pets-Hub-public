import type { GrowthBasisVerdict } from './memoryDependencies';
import type { MemoryStatus } from './memoryLifecycle';

// Memory lifecycle step 6 (2026-12-01): 记忆体检. Every rule so far only flags (nothing is changed
// or deleted on its own); this gathers what is waiting on the user into one list, so they can go
// through it once: still right / make permanent / edit / delete. "Contested" is not here — the
// rewrite card in the chat window already asks about it.

export type CheckupKind = 'past-plan' | 'old-update' | 'faded' | 'shaky-growth';

export interface CheckupItem {
  kind: CheckupKind;
  nodeId: string;
  text: string;
  /** Why it is here, in plain words. */
  why: string;
}

export const CHECKUP_GROUPS: Array<{ kind: CheckupKind; title: string; hint: string }> = [
  { hint: '日子已经过了，还不知道结果：改成结果（比如“12月2日去开会了，过了”），或者不要了就删掉', kind: 'past-plan', title: '过了日子的安排' },
  { hint: '记下很久、之后没再提过的近况：现在还是这样就点“还对”，变了就改，过去了就删', kind: 'old-update', title: '可能变了的近况' },
  { hint: '很久没想起、没提过，她想起它的分量在变小：还要就点“还要”或设成永久，不要了就删', kind: 'faded', title: '淡了的记忆' },
  { hint: '她从几段经历里得出的，那些经历后来改过或不太确定了：结论还对就点“还对”，不对就改或删', kind: 'shaky-growth', title: '依据变了的成长' },
];

export function memoryCheckup(entries: Array<{
  nodeId: string;
  text: string;
  status: MemoryStatus | null;
  growth?: { verdict: GrowthBasisVerdict };
}>): CheckupItem[] {
  const items: CheckupItem[] = [];
  for (const entry of entries) {
    const base = { nodeId: entry.nodeId, text: entry.text };
    if (entry.growth) {
      if (entry.growth.verdict === 'changed') items.push({ ...base, kind: 'shaky-growth', why: '依据的经历后来被你改过' });
      else if (entry.growth.verdict === 'weak') items.push({ ...base, kind: 'shaky-growth', why: '一半以上的依据有争议、过时或变淡了' });
      continue;
    }
    const status = entry.status;
    if (!status) continue;
    // One place per memory, most pressing first: a plan without an ending, then an outdated update, then fading.
    if (status.pastPlanDay) items.push({ ...base, kind: 'past-plan', why: `${status.pastPlanDay}的安排，那天已经过了` });
    else if (status.oldUpdateSince) items.push({ ...base, kind: 'old-update', why: `${status.oldUpdateSince}的近况，之后没再提过` });
    else if (status.fadedDays !== undefined) items.push({ ...base, kind: 'faded', why: `${status.fadedDays} 天没想起、没提过` });
  }
  return items;
}
