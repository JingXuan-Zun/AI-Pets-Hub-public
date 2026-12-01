// Deterministic clean-up of model tics in a finished reply (2026-11-25, learned from Albion's
// notes 03: measure with probes, then fix only what matches exactly, never with a second model).
//
// Measured on the user's copy (deepseek-flash): bracket asides, ellipses and tildes come from the
// personas themselves (their texts are full of them), so they are her style and stay. What the
// model adds on its own is copying itself: whole sentences from her earlier replies, none of them
// in her persona, coming back again and again (one long chat on 11-07; not reproduced in fresh
// replies on 11-25). History is what the model reads, so a copy feeds the next one. A sentence she already said word for word in at least two of her recent replies is
// dropped from the saved reply (her persona's own lines never are), plus Albion's "pledge" clauses
// ("这句我收下了") when the whole clause is just that. Rather miss one than cut a good one.

export const TIC_CLEANUP = {
  /** Her recent replies looked at. */
  lookback: 20,
  /** In this many earlier replies already → a copy. */
  repeatedIn: 2,
  /** Shorter sentences (without punctuation and asides) are never touched. */
  minSentenceChars: 10,
  /** Never drop more than this share of a reply's sentences. */
  maxDropShare: 0.5,
} as const;

const ASIDE = /[（(][^（）()]*[）)]/gu;
/** Letters, digits and CJK only: what a sentence says, not how it is punctuated. */
export function ticKey(text: string) {
  return text.replace(ASIDE, '').replace(/[\s\p{P}\p{S}]/gu, '');
}

const PLEDGE = /^(这句话?|这话|这个|那|好)?我(就|都|先)?(收下|认下|接住|接下)(了|啦|咯|喽)?$/u;

/** Splits into sentences, keeping each sentence's punctuation and any aside right after it. */
export function splitReplySentences(text: string) {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (const char of text) {
    current += char;
    if (char === '（' || char === '(') depth += 1;
    else if ((char === '）' || char === ')') && depth > 0) depth -= 1;
    else if (depth === 0 && /[。！？!?\n]/u.test(char)) {
      parts.push(current);
      current = '';
    }
  }
  if (current) parts.push(current);
  // Trailing closing quotes / tildes / ellipses stay with the sentence before them.
  return parts.reduce<string[]>((merged, part) => {
    if (merged.length && !ticKey(part) && !/[（(]/u.test(part)) merged[merged.length - 1] += part;
    else merged.push(part);
    return merged;
  }, []);
}

export interface TicCleanupResult {
  text: string;
  repeatDropped: number;
  pledgeDropped: number;
}

export function cleanReplyTics(reply: string, context: { earlierReplies: string[]; persona: string }): TicCleanupResult {
  const sentences = splitReplySentences(reply);
  const earlier = context.earlierReplies.slice(-TIC_CLEANUP.lookback).map(ticKey);
  const persona = ticKey(context.persona);
  const verdicts = sentences.map((sentence) => {
    const key = ticKey(sentence);
    if (key && PLEDGE.test(key)) return 'pledge' as const;
    if (key.length < TIC_CLEANUP.minSentenceChars || persona.includes(key)) return 'keep' as const;
    const seen = earlier.filter((text) => text.includes(key)).length;
    return seen >= TIC_CLEANUP.repeatedIn ? 'repeat' as const : 'keep' as const;
  });
  const dropCount = verdicts.filter((verdict) => verdict !== 'keep').length;
  const meaningful = sentences.filter((sentence) => ticKey(sentence)).length;
  if (!dropCount) return { pledgeDropped: 0, repeatDropped: 0, text: reply };
  // At most half the sentences go (earliest copies first); a reply that would be left empty stays as it was.
  const allowed = Math.max(1, Math.floor(meaningful * TIC_CLEANUP.maxDropShare));
  let dropped = 0;
  let repeatDropped = 0;
  let pledgeDropped = 0;
  const kept = sentences.filter((sentence, index) => {
    const verdict = verdicts[index];
    if (verdict === 'keep' || dropped >= allowed) return true;
    dropped += 1;
    if (verdict === 'repeat') repeatDropped += 1; else pledgeDropped += 1;
    return false;
  });
  const text = kept.join('').replace(/^\s+/u, '').replace(/\n{3,}/gu, '\n\n').trimEnd();
  return ticKey(text) ? { pledgeDropped, repeatDropped, text } : { pledgeDropped: 0, repeatDropped: 0, text: reply };
}

/** Clauses of a reply (split at any punctuation and asides), as keys. */
export function replyClauseKeys(text: string) {
  return text.replace(ASIDE, '|').split(/[，,、；;。！？!?\n|…～~]+/u).map(ticKey).filter(Boolean);
}

/**
 * How much her last few replies copy her earlier ones: clauses of 8+ characters already said in
 * at least two earlier replies, and openings repeated. Used by scripts/benchmark/tic-probe.cjs.
 * 2026-11-25 on the user's copy: 6% of clauses in one long chat on 11-07 (mostly openings), but 0
 * in fresh replies today, with or without a "vary your wording" note, so no such note was added.
 */
export function measureSelfCopying(replies: string[], recent = 3) {
  const keys = replies.map(ticKey);
  let copiedClauses = 0;
  const start = Math.max(0, replies.length - recent);
  for (let index = start; index < replies.length; index += 1) {
    const earlier = keys.slice(Math.max(0, index - TIC_CLEANUP.lookback), index);
    copiedClauses += replyClauseKeys(replies[index]).filter((clause) => clause.length >= 8 && earlier.filter((text) => text.includes(clause)).length >= TIC_CLEANUP.repeatedIn).length;
  }
  const openings = replies.slice(start).map((reply) => replyClauseKeys(reply)[0] ?? '').filter((opening) => opening.length >= 4);
  const sameOpening = openings.length - new Set(openings).size;
  return { copiedClauses, sameOpening };
}
