// Which words of the user's message to look for in memories and knowledge.

const SELECTIVE_CONTEXT_MIN_KEYWORD_LENGTH = 2;
const SELECTIVE_CONTEXT_MAX_KEYWORDS = 24;
// Group turns wrap the user's words in turn instructions; retrieval matches the words themselves.
const GROUP_TURN_USER_INPUT_PATTERN = /^(?:本轮用户消息|用户最近一次的话题是)：(.+)$/mu;
// The character a group turn is answering; their own knowledge section rides along.
const GROUP_TURN_LATEST_SPEAKER_PATTERN = /^群里上一句是 (.+?)：/mu;

export function normalizeContextMatchText(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, ' ')
    .trim();
}

export function collectContextKeywords(text: string) {
  const normalizedText = normalizeContextMatchText(text);
  const keywords = new Set<string>();
  const latinAndNumberWords = normalizedText.match(/[\p{L}\p{N}]{2,}/gu) ?? [];

  latinAndNumberWords.forEach((word) => {
    if (word.length >= SELECTIVE_CONTEXT_MIN_KEYWORD_LENGTH) {
      keywords.add(word);
    }
  });

  const cjkText = normalizedText.replace(/[^\u4e00-\u9fff]/gu, '');
  for (let index = 0; index < cjkText.length - 1; index += 1) {
    keywords.add(cjkText.slice(index, index + 2));
  }
  for (let index = 0; index < cjkText.length - 2; index += 1) {
    keywords.add(cjkText.slice(index, index + 3));
  }

  return Array.from(keywords)
    .filter((keyword) => keyword.length >= SELECTIVE_CONTEXT_MIN_KEYWORD_LENGTH)
    .slice(0, SELECTIVE_CONTEXT_MAX_KEYWORDS);
}

export function buildSelectiveContextQuery(userInput: string) {
  return GROUP_TURN_USER_INPUT_PATTERN.exec(userInput)?.[1]?.trim() || userInput;
}

export function extractGroupTurnSpeakerNames(userInput: string) {
  const name = GROUP_TURN_LATEST_SPEAKER_PATTERN.exec(userInput)?.[1]?.trim();
  return name ? [name] : [];
}

export function hasGlobalKnowledgeIntent(userInput: string) {
  const normalizedInput = normalizeContextMatchText(userInput);
  if (!normalizedInput) {
    return false;
  }

  return /全局知识|全局资料|项目资料|项目文档|文档|参考资料|knowledge base|global knowledge|reference/i.test(normalizedInput);
}

export function getSelectiveContextMatchStats(
  normalizedContent: string,
  keywords: string[],
) {
  const matchedKeywords = keywords.filter((keyword) => normalizedContent.includes(keyword));
  return {
    matchCount: matchedKeywords.length,
    strongMatchCount: matchedKeywords.filter((keyword) => keyword.length >= 3).length,
  };
}
