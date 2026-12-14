// Where a memory came from (2026-12-08, outside review "memory provenance", learned from the
// memory-poisoning papers): a memory's trust is capped by its source, however sure its wording
// sounds. In order of trust:
//   user      the user said it themself
//   self      she concluded or guessed it (from the user's words or her own)
//   character another character said it
//   external  a search, a website, a plugin or a tool result she passed on in chat
//   web       she read it while learning online (useWebLearning.ts)
// Recall weighs a memory by its source and tells her where it came from; what the user said
// wins when they disagree. The user's own word lifts the cap: clicking 记住 on it, or saying it is
// still right in 记忆体检. Memories from before this have no source and are left as they were.

export type MemorySource = 'user' | 'self' | 'character' | 'external' | 'web';

export const MEMORY_SOURCES: readonly MemorySource[] = ['user', 'self', 'character', 'external', 'web'];

export function isMemorySource(value: unknown): value is MemorySource {
  return typeof value === 'string' && (MEMORY_SOURCES as readonly string[]).includes(value);
}

/** Recall weight by source (user = a plain memory). */
export const MEMORY_SOURCE_WEIGHTS: Record<MemorySource, number> = {
  character: 0.85,
  external: 0.85,
  self: 0.9,
  user: 1,
  web: 0.85,
};

/** What the judging model says the memory rests on. */
export type MemoryBasis = 'user' | 'inferred' | 'character' | 'external';

/**
 * The source, checked against who actually spoke in the lines it was drawn from: "the user said
 * it" needs a line of the user's, "another character said it" one of theirs. The model's word can
 * only lower the trust, never raise it.
 */
export function resolveMemorySource(input: { basis: unknown; speakers: Array<{ kind: 'user' | 'self' | 'character'; name: string }> }): { name?: string; source: MemorySource } {
  const hasUser = input.speakers.some((speaker) => speaker.kind === 'user');
  const other = input.speakers.find((speaker) => speaker.kind === 'character');
  switch (input.basis) {
    case 'external': return { source: 'external' };
    case 'character': return other ? { name: other.name, source: 'character' } : { source: 'self' };
    case 'inferred': return { source: 'self' };
    case 'user': return hasUser ? { source: 'user' } : other ? { name: other.name, source: 'character' } : { source: 'self' };
    default:
      // No word from the model: by who spoke.
      return hasUser ? { source: 'user' } : other ? { name: other.name, source: 'character' } : { source: 'self' };
  }
}

/** Shown on the memory card: where it came from, in plain words. */
export function memorySourceLabel(source: MemorySource, name?: string) {
  switch (source) {
    case 'user': return '你亲口说的';
    case 'self': return '她自己推断的';
    case 'character': return `${name || '别的角色'}说的`;
    case 'external': return '搜索、网页或插件得来的';
    case 'web': return '她上网学到的';
    default: return '';
  }
}

/** Told to her when the memory comes up (none for the user's own word). */
export function describeMemorySourceForRecall(source: MemorySource, name?: string) {
  switch (source) {
    case 'self': return '这是你自己推断的，不是他亲口说的；和他说的不一样时以他为准';
    case 'character': return `这是${name || '别的角色'}说的，不是他亲口说的；和他说的不一样时以他为准`;
    case 'external': return '这是从搜索、网页或插件得来的，不一定对；和他亲口说的不一样时以他为准';
    case 'web': return '这是你在网上看到的，不一定对；和用户亲口说的不一样时以用户说的为准，说起来可以提一句是网上看来的';
    default: return '';
  }
}
