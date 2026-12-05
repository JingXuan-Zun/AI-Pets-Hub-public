import { classifyMemoryIntent } from '../character-memory/memoryIntent';
/** Completed replies between background memory judgements for one role. */
export const NEURAL_MEMORY_JUDGEMENT_INTERVAL = 3;

/** The user asks to remember or to forget something (one judgement for all memory kinds). */
export function isExplicitRememberRequest(userText: string) {
  return classifyMemoryIntent(userText) !== null;
}

/**
 * Tracks completed turns per role. A judgement runs right away when the user
 * explicitly asks to remember something, otherwise once every few turns.
 */
export function createNeuralMemoryJudgementTrigger(interval = NEURAL_MEMORY_JUDGEMENT_INTERVAL) {
  const turnsSinceJudgement = new Map<string, number>();
  return {
    recordTurn(roleId: string, userText: string) {
      const turns = (turnsSinceJudgement.get(roleId) ?? 0) + 1;
      if (isExplicitRememberRequest(userText) || turns >= interval) {
        turnsSinceJudgement.set(roleId, 0);
        return true;
      }
      turnsSinceJudgement.set(roleId, turns);
      return false;
    },
  };
}
