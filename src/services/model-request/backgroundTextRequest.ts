import {
  COGNITION_REQUEST_VERSION,
  type CognitionTaskKind,
  createCloudTextCognitionProvider,
  createCognitionRequestId,
  requireCognitionOutputText,
  runCognitionProvider,
} from '../../cognition';
import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import type { PetConfig, PetPersonality } from '../../types';
import { isTransientModelError, nextModelRetryDelay, waitBeforeRetry } from '../modelRetryPolicy';
import { requestGeminiResponse, requestGeminiResponseStream } from './geminiRequest';
import { requestOpenAICompatibleResponse, requestOpenAICompatibleResponseStream } from './openAICompatibleRequest';

// Model calls that are not her talking: background thinking, planning, long texts.

const AGENT_PLANNER_PERSONALITY: PetPersonality = {
  beginDialogs: [],
  chatAvatarUrl: '',
  chatHistoryMemory: '',
  customErrorMessage: '',
  greeting: '',
  knowledgeBase: '',
  dialogueCompletionPreset: '',
  neuralPersonaChatEnabled: false,
  name: 'Agent planner',
  systemInstruction: '',
  traits: [],
  userMemory: '',
  webLearningEnabled: false,
  webSearchEnabled: false,
};

export async function getConfiguredCognitionResponse(
  userInput: string,
  systemInstruction: string,
  settings: PetConfig['settings'],
  options: {
    allowReasoningContentFallback?: boolean;
    includeReasoningContentWhenPresent?: boolean;
    maxTokensOverride?: number;
    /** A small decision with a short answer: without the model thinking first (quickReplyThinking.ts). */
    quick?: boolean;
    signal?: AbortSignal | null;
    task: CognitionTaskKind;
    timeoutMs?: number | null;
  },
) {
  const plannerSettings: PetConfig['settings'] = {
    ...settings,
    webSearchEnabled: false,
  };
  const provider = createCloudTextCognitionProvider({
    execute: async (request) => {
      if (plannerSettings.llmProvider === 'openai') {
        return requestOpenAICompatibleResponse(
          [],
          request.input.text,
          request.input.systemInstruction ?? '',
          plannerSettings,
          [],
          request.signal,
          options.allowReasoningContentFallback ?? false,
          options.includeReasoningContentWhenPresent ?? false,
          options.maxTokensOverride,
          options.quick,
        );
      }

      return requestGeminiResponse(
        [],
        request.input.text,
        request.input.systemInstruction ?? '',
        AGENT_PLANNER_PERSONALITY,
        plannerSettings,
        [],
        request.signal,
        options.maxTokensOverride,
      );
    },
    id: `cloud-model.${plannerSettings.llmProvider}`,
    tasks: [options.task],
  });
  const result = await runCognitionProvider(provider, {
    input: {
      systemInstruction,
      text: userInput,
    },
    requestId: createCognitionRequestId(options.task),
    signal: options.signal ?? undefined,
    task: options.task,
    timeoutMs: options.timeoutMs,
    version: COGNITION_REQUEST_VERSION,
  });

  return requireCognitionOutputText(result);
}

/** Stream only user-facing prose. Structured plans keep the JSON request path. */
export async function* getConfiguredTextResponseStream(
  userInput: string, systemInstruction: string, settings: PetConfig['settings'],
  options: { signal?: AbortSignal; maxTokens?: number; timeoutMs?: number } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('正文生成超时，请重试。')), options.timeoutMs ?? 300_000);
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const proseSettings = { ...settings, webSearchEnabled: false };
  try {
    if (settings.llmProvider === 'openai') {
      yield* requestOpenAICompatibleResponseStream([], userInput, systemInstruction, proseSettings, [], signal, options.maxTokens);
    } else {
      yield* requestGeminiResponseStream([], userInput, systemInstruction, AGENT_PLANNER_PERSONALITY, proseSettings, [], signal, options.maxTokens);
    }
  } finally { clearTimeout(timer); controller.abort(); }
}

// Bounded so a stalled decision cannot hold a desktop task for the 5-minute transport limit.
const AGENT_PLANNER_TIMEOUT_MS = 120_000;
const AGENT_PLANNER_RETRY_DELAY_MS = 800;

/** One quiet retry: a dropped or truncated reply ("Unexpected end of JSON input") used to fail the whole task. */
export async function getAgentPlannerResponse(
  userInput: string,
  systemInstruction: string,
  settings: PetConfig['settings'],
  signal?: AbortSignal | null,
  quick?: boolean,
) {
  const attempt = () => getConfiguredCognitionResponse(userInput, systemInstruction, settings, {
    quick, signal, task: 'agent-decision', timeoutMs: AGENT_PLANNER_TIMEOUT_MS,
  });
  for (let failed = 1; ; failed += 1) {
    try {
      return await attempt();
    } catch (error) {
      // A passing failure gets up to three more tries with a growing pause; anything else one quick retry.
      const delay = signal?.aborted ? null : (isTransientModelError(error) ? nextModelRetryDelay(error, failed) : failed === 1 ? AGENT_PLANNER_RETRY_DELAY_MS : null);
      if (delay === null) throw error;
      pushFrontendRuntimeLog('agent-run', 'agent decision call failed; retrying', {
        attempt: failed, delayMs: delay, error: error instanceof Error ? error.message : String(error),
      });
      try {
        await waitBeforeRetry(delay, signal);
      } catch {
        throw error;
      }
    }
  }
}
