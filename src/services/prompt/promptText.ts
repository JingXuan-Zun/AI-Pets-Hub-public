// Small helpers for cutting and cleaning prompt text.

const SELECTIVE_CONTEXT_MAX_BLOCK_LENGTH = 1600;

export function normalizePromptSnippet(text: string) {
  return text
    .replace(/\s+/gu, ' ')
    .trim();
}

export function truncatePromptSnippet(text: string, maxLength: number) {
  const normalizedText = normalizePromptSnippet(text);
  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  return `${normalizedText.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

export function dedupePromptItems(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const normalizedValue = value.trim();
    if (!normalizedValue || seen.has(normalizedValue)) {
      return false;
    }

    seen.add(normalizedValue);
    return true;
  });
}

export function collectPromptMatches(
  text: string,
  pattern: RegExp,
  formatter: (value: string) => string,
) {
  const matches: string[] = [];
  const clonedPattern = new RegExp(pattern.source, pattern.flags);

  for (const match of text.matchAll(clonedPattern)) {
    const capturedValue = truncatePromptSnippet(match[1] ?? '', 24);
    if (!capturedValue) {
      continue;
    }

    matches.push(formatter(capturedValue));
  }

  return matches;
}

export function truncateContextBlock(text: string, maxLength = SELECTIVE_CONTEXT_MAX_BLOCK_LENGTH) {
  const trimmedText = text.trim();
  if (trimmedText.length <= maxLength) {
    return trimmedText;
  }

  return `${trimmedText.slice(0, maxLength - 3).trimEnd()}...`;
}
