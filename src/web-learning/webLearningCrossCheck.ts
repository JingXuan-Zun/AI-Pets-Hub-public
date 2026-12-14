import type { PetConfig, PetPersonality } from '../types';
import { buildCrossCheckPrompt, crossCheckQueries, parseCrossCheckVerdict, type CrossCheckVerdict } from './webLearningCheckRules';
import { estimateCostFromText } from './webLearningRules';
import { search } from './webLearningSession';
import { webLearningStore } from './webLearningStore';

// Something she found contested online is looked up three more times (user, 12-08: "反复查询相关
// 的东西 三次核对") and judged only from those results. Any failure counts as unclear: it then
// waits for the user instead of being remembered.

const RESULT_MAX_CHARS = 2500;
const JUDGE_MAX_TOKENS = 4000; // thinking models count their thinking here
const JUDGE_TIMEOUT_MS = 60_000;

export async function crossCheckClaim(options: {
  claim: string;
  config: () => PetConfig;
  personality: PetPersonality;
  report?: (note: string) => void;
  signal: AbortSignal;
}): Promise<{ note: string; verdict: CrossCheckVerdict }> {
  try {
    const results: string[] = [];
    for (const query of crossCheckQueries(options.claim)) {
      if (options.signal.aborted) return { note: '中途停了', verdict: 'unclear' };
      options.report?.(`核对：${query}`);
      results.push((await search(options.config(), options.personality, query).catch((error) => `搜索失败：${String(error)}`)).slice(0, RESULT_MAX_CHARS));
    }
    const prompt = buildCrossCheckPrompt({ claim: options.claim, results });
    const { getConfiguredCognitionResponse } = await import('../services/geminiService');
    const raw = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, options.config().settings, {
      maxTokensOverride: JUDGE_MAX_TOKENS,
      signal: options.signal,
      task: 'understanding',
      timeoutMs: JUDGE_TIMEOUT_MS,
    });
    webLearningStore.addSpend(estimateCostFromText(prompt.payload.length + prompt.systemInstruction.length, String(raw).length));
    return parseCrossCheckVerdict(String(raw));
  } catch (error) {
    return { note: `没核对成：${error instanceof Error ? error.message : String(error)}`, verdict: 'unclear' };
  }
}
