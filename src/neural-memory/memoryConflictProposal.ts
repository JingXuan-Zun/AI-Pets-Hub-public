import { findConflictingMemory } from './memoryConflict';
import type { MemoryLedger } from './memoryLedger';
import { findPlanForOutcome } from './planOutcome';
import { findSupersededMemory } from './memorySupersede';
import type { NeuralMemoryProposal } from './neuralMemoryProposalTypes';
import { memoryNotedAt } from './memoryLedger';
import { formatPlanDay, memoryPlanDay } from './memoryTime';

/** The day of a planned memory, e.g. 12月2日 ('' when it names no day). */
function planDayOf(note: { nodeId: string; text: string; createdAt?: number }, plans: { ledger: MemoryLedger; now: number }) {
  const day = memoryPlanDay(note.text, memoryNotedAt(plans.ledger[note.nodeId], note.createdAt ?? plans.now));
  return day === null ? '' : formatPlanDay(day);
}

/**
 * Proposals that contradict an old memory become "rewrite that one" (12-01, learned from
 * Lingshu): the card says which memory changes and why, and approving rewrites it in place.
 */
export function markMemoryConflicts(
  proposals: NeuralMemoryProposal[],
  notes: Array<{ nodeId: string; text: string; createdAt?: number }>,
  plans?: { ledger: MemoryLedger; now: number },
) {
  return proposals.map((proposal) => {
    if (proposal.scope === 'shared' || proposal.growth || proposal.replacesNodeId) return proposal;
    // The judging model named the memory it replaces: use it when that text is one of her memories.
    const { replacesHint, outcomeHint, ...clean } = proposal;
    const named = replacesHint ? notes.find((note) => note.text.trim() === replacesHint.trim()) : undefined;
    if (named) {
      // The model's "outcome" (audit item 10, 12-03): the plan's day straight from the plan, no done-words needed.
      const modelDay = outcomeHint && plans ? planDayOf(named, plans) : '';
      const planDay = modelDay || (plans ? findPlanForOutcome(clean.content, [named], plans.ledger, plans.now)?.day ?? '' : '');
      return {
        ...clean,
        ...(planDay ? { outcomeOfPlanDay: planDay } : {}),
        reason: `${planDay ? `这是以前那件安排（${planDay}）的结果` : '和以前记的不一样'}，批准后会改写以前那条${clean.reason ? `；${clean.reason}` : ''}`.slice(0, 200),
        replacesNodeId: named.nodeId,
        replacesText: named.text,
      };
    }
    proposal = clean;
    const found = findConflictingMemory(proposal.content, notes);
    if (!found) {
      // Step 5: the ending of a past plan rewrites that plan (planOutcome.ts).
      const plan = plans ? findPlanForOutcome(proposal.content, notes, plans.ledger, plans.now) : null;
      if (!plan) {
        // Step 7 (found by the lifecycle benchmark): a change said in other words (memorySupersede.ts).
        const superseded = findSupersededMemory(proposal.content, notes);
        if (!superseded) return proposal;
        return {
          ...proposal,
          reason: `像是“${superseded.shared}”这件事变了，批准后会改写以前那条${proposal.reason ? `；${proposal.reason}` : ''}`.slice(0, 200),
          replacesNodeId: superseded.memory.nodeId,
          replacesText: superseded.memory.text,
        };
      }
      return {
        ...proposal,
        outcomeOfPlanDay: plan.day,
        reason: `这是以前那件安排（${plan.day}）的结果，批准后那条安排会改成结果${proposal.reason ? `；${proposal.reason}` : ''}`.slice(0, 200),
        replacesNodeId: plan.memory.nodeId,
        replacesText: plan.memory.text,
      };
    }
    return {
      ...proposal,
      reason: `和以前记的不一样（${found.conflict.detail}），批准后会改写那条${proposal.reason ? `；${proposal.reason}` : ''}`.slice(0, 200),
      replacesNodeId: found.memory.nodeId,
      replacesText: found.memory.text,
    };
  });
}
