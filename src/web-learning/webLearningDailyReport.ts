import type { MutableRefObject } from 'react';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { getDesktopPetSlot } from '../multiPetRoster';
import type { PetConfig } from '../types';
import { buildDailyReportInstruction, isDailyReportDue, unreportedLearning } from './webLearningCheckRules';
import { webLearningStore } from './webLearningStore';
import { askInCharacter, postLineAs, waitUntilQuiet } from './webLearningVoice';

// Once a day each character who learned something online tells the user what she kept (user,
// 12-08: "每天都要向我报告学习到了什么，我好及时阻止"). In her own chat and voice; when the user
// is away the phone relay carries the line there. A failed report is tried again at the next check.

const QUIET_WAIT_MS = 3 * 60 * 1000;
let reporting = false;

export async function maybeGiveDailyLearningReport(configRef: MutableRefObject<PetConfig>, now = Date.now()) {
  if (reporting) return;
  const state = webLearningStore.get();
  const lastReportAt = state.lastReportAt ?? 0;
  const pending = unreportedLearning(state.entries, lastReportAt);
  if (!isDailyReportDue({ endedAts: pending.map((entry) => entry.endedAt), lastReportAt, now })) return;
  reporting = true;
  try {
    await waitUntilQuiet(QUIET_WAIT_MS);
    const byPet = new Map<string, typeof pending>();
    pending.forEach((entry) => byPet.set(entry.petId, [...(byPet.get(entry.petId) ?? []), entry]));
    let failed = false;
    for (const [petId, entries] of byPet) {
      const slot = getDesktopPetSlot(configRef.current, petId);
      if (!slot) continue; // the character is gone: nothing to report for her
      const items = entries.flatMap((entry) => (entry.learned ?? []).map((item) => ({ ...item, site: entry.site })));
      try {
        const line = await askInCharacter(configRef.current, petId, buildDailyReportInstruction({ items }));
        if (line) postLineAs(petId, slot.personality.name, line);
        pushFrontendRuntimeLog('上网学习', '每日学习汇报', { items: items.length, kept: items.filter((item) => item.kept).length, petId });
      } catch (error) {
        failed = true;
        pushFrontendRuntimeLog('上网学习', '每日学习汇报没发出去，稍后再试', { petId, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    if (!failed) webLearningStore.markReported(Date.now());
  } finally {
    reporting = false;
  }
}
