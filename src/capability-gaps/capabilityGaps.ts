import type { PetConfig } from '../types';

// "缺的能力" (12-03, user): she agreed to close her browser after use, then could not — there was
// no close action — and nobody could tell whether it was the user, her memory or a missing ability.
// Now, when the user asks for something she has no tool or setting for, she says so and writes it
// here: what the user wanted and what is missing. The user sees the list in Settings → 体检, and
// it is the ready-made request for the developer (or a future dev assistant).

export const CAPABILITY_GAP_MAX = 50;

export interface CapabilityGap {
  /** First time it came up. */
  at: number;
  /** How many times the user asked for it. */
  count: number;
  id: string;
  lastAt: number;
  /** What is lacking, in her words: "浏览器工具没有关闭动作". */
  missing: string;
  /** Who was asked (slot id). */
  petId: string;
  /** done = the user marked it as added; kept so the list shows what was asked before. */
  status: 'open' | 'done';
  /** What the user wanted, short: "用完浏览器后关掉它". */
  wanted: string;
}

export function listCapabilityGaps(config: PetConfig) {
  return config.capabilityGaps ?? [];
}

const key = (text: string) => text.replace(/[\s，。！？、,.!?“”"'（）()]/gu, '').toLowerCase();

/** Adds a gap, or counts it again when the same wish is already open. */
export function addCapabilityGap(config: PetConfig, input: { missing: string; petId: string; wanted: string }, now = Date.now()) {
  const wanted = input.wanted.trim().slice(0, 120);
  const missing = input.missing.trim().slice(0, 200);
  const gaps = listCapabilityGaps(config);
  const same = gaps.find((gap) => gap.status === 'open' && key(gap.wanted) === key(wanted));
  if (same) {
    const updated: CapabilityGap = { ...same, count: same.count + 1, lastAt: now, missing: missing || same.missing };
    return { config: { ...config, capabilityGaps: gaps.map((gap) => (gap.id === same.id ? updated : gap)) }, gap: updated, repeated: true };
  }
  const gap: CapabilityGap = { at: now, count: 1, id: `gap-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, lastAt: now, missing, petId: input.petId, status: 'open', wanted };
  // Oldest done ones go first when the list is full, then the oldest open ones.
  const kept = [...gaps, gap];
  while (kept.length > CAPABILITY_GAP_MAX) {
    const doneIndex = kept.findIndex((item) => item.status === 'done');
    kept.splice(doneIndex >= 0 ? doneIndex : 0, 1);
  }
  return { config: { ...config, capabilityGaps: kept }, gap, repeated: false };
}

export function setCapabilityGapStatus(config: PetConfig, id: string, status: CapabilityGap['status']): PetConfig {
  return { ...config, capabilityGaps: listCapabilityGaps(config).map((gap) => (gap.id === id ? { ...gap, status } : gap)) };
}

export function removeCapabilityGap(config: PetConfig, id: string): PetConfig {
  return { ...config, capabilityGaps: listCapabilityGaps(config).filter((gap) => gap.id !== id) };
}
