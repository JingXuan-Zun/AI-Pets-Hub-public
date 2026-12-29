/** Something clicked in the brain. */
export interface BrainPick { at: number; id: string }

const TWICE_WITHIN_MS = 900;

/**
 * Whether the last two clicks were a double click on one and the same thing: the first may enter a
 * group, and the second then lands on whatever came under the pointer (12-29).
 */
export function pickedTwice(picks: BrainPick[], now: number) {
  const [first, second] = picks.slice(-2);
  return Boolean(second) && first.id === second.id && now - first.at < TWICE_WITHIN_MS;
}
