// Contradiction check for knowledge memories (2026-12-01, learned from Lingshu's
// contradiction.py). Two memories that are nearly the same text but differ by a "不", a number or
// an opposite word ("他爱喝咖啡" / "他不喝咖啡了", "7 点起" / "6 点起", "开始健身" / "停止健身")
// are not duplicates and must not both stay: the new one is a change, so the proposal becomes
// "rewrite that old memory". No model: only pairs that are already near-duplicates are compared,
// and only the differing parts are looked at, so ordinary rewording is not flagged.

export type MemoryConflictKind = 'negation' | 'number' | 'antonym';

export interface MemoryConflict {
  kind: MemoryConflictKind;
  /** Plain words for the card ("多了“不”"、"数字不同 7 → 6"). */
  detail: string;
}

/** Similarity (shared characters in order) at which two memories count as "about the same thing". */
export const MEMORY_CONFLICT_SIMILARITY = 0.6;
/** Besides the negation / number / opposite word, at most this many other characters may differ. */
const MAX_OTHER_DIFFERENCE = 1;
// Little words that may come and go with a change ("他不喝咖啡了" vs "他爱喝咖啡").
const FILLERS = new Set([...'了很都也还再就会要在着过的地得呢吧啊爱又才最更太真挺']);

const normalize = (text: string) => text.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');

// Words that contain a negation character but do not negate.
const NOT_NEGATIONS = ['非常', '无论', '未来', '不过是', '否则', '不错', '没事', '不久', '无聊', '不少', '无限', '别人', '别的', '特别', '分别', '区别', '告别', '无数', '不仅', '不但', '并非常'];
const NEGATIONS = ['不再', '再也不', '不', '没有', '没', '未', '无', '别', '勿', '非', '戒了', '戒', '停了', '不想'];
const ANTONYMS: Array<[string, string]> = [
  ['喜欢', '讨厌'], ['喜欢', '不喜欢'], ['爱', '恨'], ['开始', '停止'], ['开始', '停'], ['已经', '还没'], ['已', '未'],
  ['能', '不能'], ['会', '不会'], ['要', '不要'], ['同意', '反对'], ['成功', '失败'], ['允许', '禁止'], ['增加', '减少'],
  ['胖', '瘦'], ['早', '晚'], ['多', '少'], ['大', '小'], ['热', '冷'], ['上班', '辞职'], ['在一起', '分手'], ['考上', '没考上'],
];

function commonLength(left: string, right: string) {
  let previous = new Uint16Array(right.length + 1);
  for (let i = 1; i <= left.length; i += 1) {
    const current = new Uint16Array(right.length + 1);
    for (let j = 1; j <= right.length; j += 1) current[j] = left[i - 1] === right[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    previous = current;
  }
  return previous[right.length];
}

/** 0–1: how much of the two texts is the same characters in the same order. */
export function memorySimilarity(left: string, right: string) {
  const a = normalize(left); const b = normalize(right);
  if (!a || !b) return 0;
  return (2 * commonLength(a, b)) / (a.length + b.length);
}

/** What is left of the differing parts once the change itself and little words are set aside. */
function otherDifference(parts: { left: string; right: string }, remove: string[]) {
  const strip = (text: string) => {
    let value = remove.reduce((acc, word) => (word ? acc.split(word).join('') : acc), text);
    value = value.replace(new RegExp(`\\d+(?:\\.\\d+)?|[${CHINESE_DIGITS}]`, 'gu'), '');
    return [...value.replace(/[\s□]/gu, '')].filter((char) => !FILLERS.has(char)).join('');
  };
  return strip(parts.left).length + strip(parts.right).length;
}

/** The parts of each text that the other does not have (longest-common-subsequence diff). */
function differingParts(left: string, right: string) {
  const n = left.length; const m = right.length;
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) {
    table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  let i = 0; let j = 0; let onlyLeft = ''; let onlyRight = '';
  const leftParts: string[] = []; const rightParts: string[] = [];
  const flush = () => { if (onlyLeft) leftParts.push(onlyLeft); if (onlyRight) rightParts.push(onlyRight); onlyLeft = ''; onlyRight = ''; };
  while (i < n && j < m) {
    if (left[i] === right[j]) { flush(); i += 1; j += 1; } else if (table[i + 1][j] >= table[i][j + 1]) { onlyLeft += left[i]; i += 1; } else { onlyRight += right[j]; j += 1; }
  }
  onlyLeft += left.slice(i); onlyRight += right.slice(j); flush();
  return { left: leftParts.join(' '), right: rightParts.join(' ') };
}

const CHINESE_DIGITS = '零〇一二两三四五六七八九十百千万';
function numbersIn(text: string) {
  return (text.match(new RegExp(`\\d+(?:\\.\\d+)?|[${CHINESE_DIGITS}]{1,6}`, 'gu')) ?? []).sort();
}

function maskNonNegations(text: string) {
  return NOT_NEGATIONS.reduce((value, word) => value.split(word).join('□'.repeat(word.length)), text);
}

/** Do these two memories say opposite things about the same matter? Null when not (or when not similar). */
export function findMemoryConflict(newText: string, oldText: string): MemoryConflict | null {
  const fresh = normalize(newText); const old = normalize(oldText);
  if (!fresh || !old || fresh === old) return null;
  if (memorySimilarity(fresh, old) < MEMORY_CONFLICT_SIMILARITY) return null;
  const parts = differingParts(maskNonNegations(fresh), maskNonNegations(old));
  const sameMatter = (remove: string[]) => otherDifference(parts, remove) <= MAX_OTHER_DIFFERENCE;
  for (const [a, b] of ANTONYMS) {
    if (((parts.left.includes(a) && parts.right.includes(b)) || (parts.left.includes(b) && parts.right.includes(a))) && sameMatter([a, b])) {
      return { detail: `“${parts.right.includes(a) ? a : b}”变成了“${parts.left.includes(a) ? a : b}”`, kind: 'antonym' };
    }
  }
  const negation = NEGATIONS.find((word) => parts.left.includes(word) !== parts.right.includes(word));
  if (negation && sameMatter(NEGATIONS)) return { detail: parts.left.includes(negation) ? `新的多了“${negation}”` : `旧的有“${negation}”，新的没有`, kind: 'negation' };
  const newNumbers = numbersIn(fresh); const oldNumbers = numbersIn(old);
  if (newNumbers.length && oldNumbers.length && newNumbers.join('|') !== oldNumbers.join('|') && sameMatter([])) {
    return { detail: `数字不同：${oldNumbers.join('、')} → ${newNumbers.join('、')}`, kind: 'number' };
  }
  return null;
}

/** The old memory a new one contradicts (most similar first), if any. */
export function findConflictingMemory(newText: string, memories: Array<{ nodeId: string; text: string }>) {
  return memories
    .map((memory) => ({ memory, similarity: memorySimilarity(newText, memory.text) }))
    .filter((item) => item.similarity >= MEMORY_CONFLICT_SIMILARITY)
    .sort((left, right) => right.similarity - left.similarity)
    .map((item) => ({ conflict: findMemoryConflict(newText, item.memory.text), memory: item.memory }))
    .find((item) => item.conflict) as { conflict: MemoryConflict; memory: { nodeId: string; text: string } } | undefined ?? null;
}
