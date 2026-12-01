import { useEffect, type MutableRefObject } from 'react';
import { readCharacterCognition, updateCharacterCognition } from '../character-cognition/characterCognitionStore';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import { getRenderableDesktopPetSlots } from '../multiPetRoster';
import type { PetConfig } from '../types';
import { hasFollowUpConcern, pickFollowUp, withFollowUpConcern } from './memoryFollowUp';
import { readMemoryLedger, recordMemoryEvent } from './memoryLedger';
import { loadNeuralMemoryNotes } from './neuralMemoryStaging';

// Pet window: at start and every few hours, each 知识记忆人格 character with a state looks for a
// plan of the user's whose day just passed, and keeps it on her mind to ask about (memoryFollowUp.ts).

const CHECK_EVERY_MS = 3 * 60 * 60 * 1000;

export async function checkMemoryFollowUps(config: PetConfig, now = Date.now()) {
  for (const slot of getRenderableDesktopPetSlots(config)) {
    if (slot.personality?.neuralPersonaChatEnabled !== true) continue;
    const cognition = readCharacterCognition(slot.id);
    if (!cognition || hasFollowUpConcern(cognition)) continue;
    const note = pickFollowUp(await loadNeuralMemoryNotes(slot.id), readMemoryLedger(slot.id), now);
    if (!note) continue;
    updateCharacterCognition(slot.id, (current) => withFollowUpConcern(current, note, now));
    recordMemoryEvent(slot.id, note.nodeId, { at: now, kind: 'follow-up' });
    pushFrontendRuntimeLog('memory', 'a past plan is on a character\'s mind to ask about', { nodeId: note.nodeId, roleId: slot.id });
  }
}

export function useMemoryFollowUp({ configRef }: { configRef: MutableRefObject<PetConfig> }) {
  useEffect(() => {
    const run = () => {
      checkMemoryFollowUps(configRef.current).catch((error) => {
        pushFrontendRuntimeLog('memory', 'follow-up check failed', { error: error instanceof Error ? error.message : String(error) });
      });
    };
    const first = window.setTimeout(run, 20_000);
    const timer = window.setInterval(run, CHECK_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [configRef]);
}
