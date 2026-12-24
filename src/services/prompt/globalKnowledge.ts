import type { PetPersonality } from '../../types';
import { getSelectiveContextMatchStats, normalizeContextMatchText } from './contextKeywords';
import { splitMemoryEntries } from './memoryContext';
import { truncateContextBlock } from './promptText';

// Picks the parts of the knowledge base that fit the user's message.

// The global knowledge base can be a whole design document; only the sections the
// user is asking about are attached, up to this many characters.
const GLOBAL_KNOWLEDGE_MAX_LENGTH = 4000;
const GLOBAL_KNOWLEDGE_HEADING_PATTERN = /^#{1,6}\s/u;
// A top-level "# title" starts a separate document inside the knowledge base.
const GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN = /^#\s+/u;
const GLOBAL_KNOWLEDGE_MIN_SECTION_SCORE = 8;
// Sections longer than this are cut into pieces that can be attached on their own.
const GLOBAL_KNOWLEDGE_CHUNK_LENGTH = 1800;
// Words too common to say which document a question is about ("你们对整个游戏…" names the game, not "你们自己的世界").
const GLOBAL_KNOWLEDGE_OUTLINE_IGNORED_WORDS = ['你们', '我们', '她们', '他们', '自己', '什么', '怎么', '这个', '那个', '一个', '整个', '看法', '觉得'];
// A section whose heading carries this marker holds standing instructions for the characters
// (how to read the rest of the document); it rides along whenever the knowledge base attaches.
const GLOBAL_KNOWLEDGE_PINNED_MARKER = '给角色看的说明';
const GLOBAL_KNOWLEDGE_MENTION_CAP = 5;
const GLOBAL_KNOWLEDGE_HEADING_WEIGHT = 4;

type RoleKnowledgeAttachment = {
  content: string;
  matchCount: number;
  strongMatchCount: number;
  selectedChunkCount: number;
  totalContentLength: number;
  triggerReason: string;
};

/**
 * "What do you think of the whole game / the outline of the plan" and the like. The topic used to
 * need a word from a fixed list; now the title of any of the user's own documents counts too, and
 * more ways of asking about the whole (audit 12-01 item 12). Asking for an opinion ("怎么评价"
 * "觉得怎么样") only counts with a document's title: about a single topic it gets that section.
 */
const OVERVIEW_WHOLE = /(整个|整体|总体|全部|全貌|大纲|总览|概览|概述|整份|全文|从头到尾|全篇|总的来说|整体上)/u;
const OVERVIEW_OPINION = /(怎么评价|评价一下|觉得(?:咋样|怎么样|如何))/u;
const OVERVIEW_TOPIC = /(游戏|项目|文档|资料|设定|故事|世界观|方案|设计|计划)/u;

export function hasGlobalOverviewIntent(userInput: string, content: string, keywords: string[]) {
  const whole = OVERVIEW_WHOLE.test(userInput);
  if (!whole && !OVERVIEW_OPINION.test(userInput)) return false;
  if (whole && OVERVIEW_TOPIC.test(userInput)) return true;
  // Document titles ("# 游戏设计") only: a section heading ("## 世界观") is one topic.
  const titles = content.split(/\r?\n/u)
    .filter((line) => GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN.test(line))
    .map((line) => normalizeContextMatchText(line.replace(/^#+\s*/u, '')))
    .join(' ');
  return keywords.some((keyword) => keyword.length >= 2
    && !GLOBAL_KNOWLEDGE_OUTLINE_IGNORED_WORDS.some((word) => keyword.includes(word))
    && titles.includes(keyword));
}

/**
 * The skeleton of a long knowledge base: every heading plus the opening of its section,
 * shared out evenly within the budget, so the whole thing can be talked about at once.
 * Empty when the text is short (it is attached whole anyway) or has no headings.
 */
export function buildGlobalKnowledgeOutline(content: string, keywords: string[] = []) {
  const trimmedContent = content.trim();
  if (trimmedContent.length <= GLOBAL_KNOWLEDGE_MAX_LENGTH) {
    return trimmedContent;
  }
  if (!trimmedContent.split(/\r?\n/u).some((line) => GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(line))) {
    return '';
  }

  const { pinned, rest } = splitPinnedGlobalKnowledgeSections(trimmedContent);
  // With several documents ("# title"), outline the ones the question names (the whole
  // game -> the game design); when it names none, outline them all.
  const bookOf = (entry: { book: string; text: string }) => entry.book
    || ((entry.text.split(/\r?\n/u)[0] ?? '').match(GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN) ? (entry.text.split(/\r?\n/u)[0] ?? '').replace(GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN, '').trim() : '');
  const books = [...new Set(rest.map(bookOf).filter(Boolean))];
  const namedBooks = books.filter((title) => {
    const normalizedTitle = normalizeContextMatchText(title);
    return keywords.some((keyword) => (
      !GLOBAL_KNOWLEDGE_OUTLINE_IGNORED_WORDS.some((word) => keyword.includes(word))
      && normalizedTitle.includes(keyword)
    ));
  });
  const outlined = namedBooks.length && namedBooks.length < books.length
    ? rest.filter((entry) => namedBooks.includes(bookOf(entry)))
    : rest;
  // Continuation pieces of a long section add no new heading to the outline.
  const sections = outlined.filter(({ text }) => !(text.split(/\r?\n/u)[0] ?? '').endsWith('（续）')).map(({ text }) => {
    const [firstLine = '', ...lines] = text.split(/\r?\n/u);
    const hasHeading = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine);
    return {
      body: (hasHeading ? lines.join(' ') : text).replace(/\s+/gu, ' ').trim(),
      heading: hasHeading ? firstLine.trim() : '',
    };
  });
  const note = '（以下是目录和每一节的开头，不是全文；想细聊某一部分，可以请用户再问那一部分。）';
  const fixedLength = pinned.reduce((total, text) => total + text.length + 1, note.length);
  const headingsLength = sections.reduce((total, entry) => total + entry.heading.length + 1, fixedLength);
  const perBody = Math.max(0, Math.floor((GLOBAL_KNOWLEDGE_MAX_LENGTH - headingsLength) / Math.max(1, sections.length)) - 2);

  return [
    ...pinned,
    note,
    ...sections.map(({ body, heading }) => {
      const opening = body.length > perBody ? `${body.slice(0, Math.max(0, perBody - 1))}…` : body;
      return [heading, opening].filter(Boolean).join('\n');
    }),
  ].join('\n');
}

function countOccurrences(text: string, keyword: string) {
  let count = 0;
  for (let index = text.indexOf(keyword); index >= 0; index = text.indexOf(keyword, index + keyword.length)) {
    count += 1;
  }
  return count;
}

/**
 * How much a section is about the user's words: repeated mentions count (capped), longer
 * keywords count double, and a keyword in the section's heading counts most — the heading
 * says what the section is about, a passing mention in a long list does not.
 */
function scoreGlobalKnowledgeSection(text: string, keywords: string[]) {
  const [firstLine = '', ...rest] = text.split(/\r?\n/u);
  const hasHeading = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine);
  const heading = hasHeading ? normalizeContextMatchText(firstLine) : '';
  const body = normalizeContextMatchText(hasHeading ? rest.join('\n') : text);
  return keywords.reduce((score, keyword) => {
    const weight = keyword.length >= 3 ? 2 : 1;
    const mentions = Math.min(countOccurrences(body, keyword), GLOBAL_KNOWLEDGE_MENTION_CAP);
    const inHeading = heading.includes(keyword) ? GLOBAL_KNOWLEDGE_HEADING_WEIGHT : 0;
    return score + weight * (mentions + inHeading);
  }, 0);
}

/** Splits the knowledge base at Markdown headings (or paragraphs when it has none). */
function splitGlobalKnowledgeSections(content: string) {
  const lines = content.split(/\r?\n/u);
  if (!lines.some((line) => GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(line))) {
    return splitMemoryEntries(content);
  }
  const sections: string[] = [];
  let current: string[] = [];
  lines.forEach((line) => {
    if (GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(line) && current.some((entry) => entry.trim())) {
      sections.push(current.join('\n').trim());
      current = [];
    }
    current.push(line);
  });
  if (current.some((entry) => entry.trim())) sections.push(current.join('\n').trim());
  return sections;
}

/**
 * The sections that match the user's words, best first until the budget is used, kept in
 * document order. Asking about the documents in general attaches the opening sections.
 */
export function selectGlobalKnowledgeSections(
  content: string,
  keywords: string[],
  asksForKnowledge: boolean,
  speakerNames: string[] = [],
) {
  const trimmedContent = content.trim();
  if (trimmedContent.length <= GLOBAL_KNOWLEDGE_MAX_LENGTH) {
    const stats = getSelectiveContextMatchStats(normalizeContextMatchText(trimmedContent), keywords);
    return asksForKnowledge || (stats.matchCount >= 6 && stats.strongMatchCount >= 3) ? trimmedContent : '';
  }

  const { pinned, rest } = splitPinnedGlobalKnowledgeSections(trimmedContent);
  const sections = rest.map((entry, index) => {
    const heading = entry.text.split(/\r?\n/u)[0] ?? '';
    return {
      index,
      // The character being answered in a group turn: her own section comes first.
      isSpeaker: GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(heading) && speakerNames.some((name) => heading.includes(name)),
      score: scoreGlobalKnowledgeSection(entry.text, keywords),
      text: labelGlobalKnowledgeSection(truncateContextBlock(entry.text, GLOBAL_KNOWLEDGE_MAX_LENGTH), entry.book),
    };
  });
  const relevant = sections
    .filter((entry) => !entry.isSpeaker && entry.score >= GLOBAL_KNOWLEDGE_MIN_SECTION_SCORE)
    .sort((left, right) => right.score - left.score || left.index - right.index);
  const speakers = sections.filter((entry) => entry.isSpeaker);
  const candidates = speakers.length || relevant.length
    ? [...speakers, ...relevant]
    : (asksForKnowledge ? sections : []);
  if (!candidates.length) {
    return '';
  }
  const selected: typeof sections = [];
  let usedLength = pinned.reduce((total, text) => total + text.length + 2, 0);
  candidates.forEach((entry) => {
    const cost = entry.text.length + 2;
    if (usedLength + cost > GLOBAL_KNOWLEDGE_MAX_LENGTH) return;
    selected.push(entry);
    usedLength += cost;
  });

  return [
    ...pinned,
    ...selected.sort((left, right) => left.index - right.index).map((entry) => entry.text),
  ].join('\n\n');
}

/** Names the document ("# title") a section comes from, so excerpts of different documents are not mixed up. */
function labelGlobalKnowledgeSection(text: string, book: string) {
  return book ? `（出自《${book}》）\n${text}` : text;
}

/**
 * Sections marked as standing instructions for the characters, and everything else with the
 * title of the document ("# title") each one sits in.
 */
function splitPinnedGlobalKnowledgeSections(content: string) {
  const pinned: string[] = [];
  const rest: Array<{ book: string; text: string }> = [];
  let book = '';
  splitGlobalKnowledgeSections(content).forEach((text) => {
    const firstLine = text.split(/\r?\n/u)[0] ?? '';
    if (GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN.test(firstLine)) {
      book = firstLine.replace(GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN, '').trim();
    }
    const isPinned = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine) && firstLine.includes(GLOBAL_KNOWLEDGE_PINNED_MARKER);
    if (isPinned) {
      pinned.push(truncateContextBlock(text, GLOBAL_KNOWLEDGE_MAX_LENGTH / 2));
    } else {
      const sectionBook = GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN.test(firstLine) ? '' : book;
      splitLongGlobalKnowledgeSection(text).forEach((chunk) => rest.push({ book: sectionBook, text: chunk }));
    }
  });
  return { pinned, rest };
}

/**
 * A section longer than a chunk is cut at paragraph (then line) boundaries into pieces that
 * each repeat the heading, so one part of a long section can be picked without the rest.
 */
function splitLongGlobalKnowledgeSection(text: string) {
  if (text.length <= GLOBAL_KNOWLEDGE_CHUNK_LENGTH) {
    return [text];
  }
  const [firstLine = '', ...lines] = text.split(/\r?\n/u);
  const heading = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine) ? firstLine.trim() : '';
  const body = heading ? lines.join('\n') : text;
  const pieces = body.split(/\r?\n\s*\r?\n/u).flatMap((paragraph) => (
    paragraph.length <= GLOBAL_KNOWLEDGE_CHUNK_LENGTH ? [paragraph] : paragraph.split(/\r?\n/u)
  )).flatMap((piece) => {
    const parts: string[] = [];
    for (let index = 0; index < piece.length; index += GLOBAL_KNOWLEDGE_CHUNK_LENGTH) {
      parts.push(piece.slice(index, index + GLOBAL_KNOWLEDGE_CHUNK_LENGTH));
    }
    return parts;
  }).filter((piece) => piece.trim());

  const chunks: string[] = [];
  let current = '';
  pieces.forEach((piece) => {
    if (current && current.length + piece.length + 2 > GLOBAL_KNOWLEDGE_CHUNK_LENGTH) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${piece}` : piece;
  });
  if (current) chunks.push(current);

  return chunks.map((chunk, index) => {
    const chunkHeading = heading && index > 0 ? `${heading}（续）` : heading;
    return chunkHeading ? `${chunkHeading}\n${chunk.trim()}` : chunk.trim();
  });
}

export function resolveRoleKnowledgeAttachment(
  personality: PetPersonality,
  userInput: string,
): RoleKnowledgeAttachment | null {
  const content = personality.knowledgeBase.trim();
  if (!content) {
    return null;
  }

  void userInput;

  return {
    content,
    matchCount: 0,
    strongMatchCount: 0,
    selectedChunkCount: 1,
    totalContentLength: content.length,
    triggerReason: '角色知识库作为常驻总纲直接进入 prompt',
  };
}
