import { eventCore, sharedRun } from './planOutcome';

// Found by the lifecycle benchmark (12-01): the contradiction check (memoryConflict.ts) only catches
// near-identical wording ("他每天晚上去跑步" → "他每天晚上不去跑步了"). Said another way —
// "他每天早上要喝一杯美式咖啡" → "他不喝咖啡了，改喝茶" — the old memory stayed, unmarked and ranked
// first. This catches a change said in other words: the new memory says something stopped or was
// replaced, and it is about the same matter as exactly one old memory (a shared word like 咖啡).
// The card still shows which memory would be rewritten, and the user decides.

/** Words that say something changed: stopped, no longer, switched, quit, moved. */
const CHANGE_WORDS = /不再|再也不|戒|已经不|现在不|没再|不.{1,4}了|改(?:喝|吃|用|玩|去|成|到|学)|换(?:了|成|到)|搬(?:到|走|家)|辞职|离职|分手|退(?:了|掉)/u;

/** The one old memory this new memory replaces, or null (none, or more than one equally close). */
export function findSupersededMemory(newText: string, memories: Array<{ nodeId: string; text: string }>) {
  if (!CHANGE_WORDS.test(newText)) return null;
  const core = eventCore(newText);
  const scored = memories
    .map((memory) => ({ memory, shared: sharedRun(eventCore(memory.text), core) }))
    // Two characters of the same matter (咖啡, 工作); an old memory that is itself a stop is left alone.
    .filter((item) => item.shared.length >= 2 && !CHANGE_WORDS.test(item.memory.text))
    .sort((left, right) => right.shared.length - left.shared.length);
  if (!scored.length) return null;
  if (scored[1] && scored[1].shared.length === scored[0].shared.length) return null; // unclear which one
  return { memory: scored[0].memory, shared: scored[0].shared };
}
