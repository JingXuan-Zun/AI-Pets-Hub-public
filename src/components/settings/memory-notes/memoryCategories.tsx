import type { NeuralPersonaNode } from '../../../character-graph/neural-persona';

// The brain's categories (大类: 经历, 偏好, 关系 …) beside the list, which is sorted by topic
// (12-29, user: "左侧有很多 不知道哪些是在大分组经历里面的"). One topic holds memories of several
// categories, so each header says which, and the category you are in is marked in the list.

export interface CategoryCount { count: number; name: string }

/** How many of these memories are in each category, the biggest first. */
export function countCategories(notes: NeuralPersonaNode[], categoryOf: (node: NeuralPersonaNode) => string): CategoryCount[] {
  const counts = new Map<string, number>();
  notes.forEach((note) => { const name = categoryOf(note); counts.set(name, (counts.get(name) ?? 0) + 1); });
  return [...counts.entries()].map(([name, count]) => ({ count, name })).sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
}

/** Above the list: every category with its number; a click flies the brain there, another click back out. */
export function MemoryCategoryChips({ active, categories, onPick }: { active: string | null; categories: CategoryCount[]; onPick: (name: string | null) => void }) {
  if (categories.length < 2) return null;
  return (
    <div data-memory-categories className="flex flex-wrap gap-1 px-3 pb-2">
      {categories.map(({ count, name }) => (
        <button
          key={name}
          type="button"
          aria-pressed={active === name}
          title={active === name ? '再点一下回到全脑' : `在大脑里进入「${name}」，并在下面标出来`}
          onClick={() => onPick(active === name ? null : name)}
          className={`rounded-full border px-2 py-0.5 text-2xs ${active === name ? 'border-amber-500 bg-amber-400 font-semibold text-black' : 'border-border text-muted-foreground hover:border-amber-400 hover:text-foreground'}`}
        >
          {name} {count}
        </button>
      ))}
    </div>
  );
}

/** In a topic's header: which categories its memories are in, the one you are in first and in gold. */
export function TopicCategories({ active, categories }: { active: string | null; categories: CategoryCount[] }) {
  const ordered = [...categories].sort((left, right) => Number(right.name === active) - Number(left.name === active));
  return (
    <span data-topic-categories title={categories.map(({ count, name }) => `${name} ${count} 条`).join('，')} className="min-w-0 flex-1 truncate font-normal text-muted-foreground/70">
      {ordered.map(({ count, name }) => (
        <span key={name} className={`mr-1.5 ${name === active ? 'font-semibold text-amber-600' : ''}`}>{name}{categories.length > 1 ? count : ''}</span>
      ))}
    </span>
  );
}
