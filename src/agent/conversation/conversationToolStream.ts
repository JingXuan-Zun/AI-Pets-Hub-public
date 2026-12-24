import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import { createLoopMessages } from './conversationLoopMessages';
import { ConversationLoopOutcome } from './conversationLoopOutcome';
import { logToolRound, traceRoundWithoutTools } from './conversationLoopTrace';
import { windowsBeforeFirstRound } from './conversationPreLook';
import { mayAnswerQuickly } from './conversationRequestWords';
import { secondLookQuestion } from './conversationSecondLook';
import {
  listConversationToolDefinitions,
  runConversationToolCalls,
  type ConversationToolResult,
  type ConversationToolRuntime,
} from './conversationTools';
import { createConversationToolSink, type ConversationToolTurn } from './conversationToolTypes';

// The loop itself. Its parts: conversationRequestWords (reading the wording), conversationPreLook
// (windows read beforehand), conversationSecondLook (asked once more after a reply without tools),
// conversationLoopMessages (what goes back to the model), conversationLoopOutcome (how it ended:
// task card, runtime world, her browser), conversationLoopTrace (logs).

export { claimsSomethingDone, looksLikeActionRequest, looksLikeStandingRequest, mayAnswerQuickly } from './conversationRequestWords';
export { windowsBeforeFirstRound } from './conversationPreLook';
export { noteStepResults as noteUnresolvedToolFailures } from './stepFailures';

export const CONVERSATION_LOOP_MAX_ROUNDS = 8;
/** Operating the computer takes a round per action (each one needs to see the last result). */
export const CONVERSATION_LOOP_DESKTOP_MAX_ROUNDS = 40;

export interface ConversationLoopEvent {
  calls: Array<{ arguments: string; name: string }>;
  results: ConversationToolResult[];
  round: number;
}

/** Keeps rounds readable: text that starts right after earlier text gets a break. */
const breakAfter = (text: string) => (text && !/\s$/u.test(text) ? ['\n\n'] : []);

/**
 * One model reply that may call tools: each round streams its text, then the tool calls run
 * and their results go back to the model, until it answers without calling a tool. Callers
 * consume it like an ordinary reply stream, so voice, expressions and memory capture work
 * unchanged.
 */
export async function* streamConversationWithTools(options: {
  maxRounds?: number;
  onToolRound?: (event: ConversationLoopEvent) => void;
  requestRound: (toolTurn: ConversationToolTurn) => Promise<AsyncIterable<unknown>>;
  runtime: ConversationToolRuntime;
}): AsyncGenerator<string> {
  const { runtime } = options;
  const maxRounds = options.maxRounds ?? (runtime.desktop ? CONVERSATION_LOOP_DESKTOP_MAX_ROUNDS : CONVERSATION_LOOP_MAX_ROUNDS);
  const tools = listConversationToolDefinitions(runtime);
  const messages = createLoopMessages();
  const outcome = new ConversationLoopOutcome(runtime, tools.some((tool) => tool.function.name === 'verify_goal'));
  let lastText = '';
  // The hidden second look (conversationSecondLook.ts): asked at most once, its text shown only if she then acts.
  let secondLook: 'no' | 'asking' | 'done' = 'no';
  // Fast rounds (2026-12-15, after OpenAI Skydive): almost every desktop task spent its first model
  // round (1–2 s) on list_windows. The loop reads the window list itself (locally, well under a
  // second) and hands it over with the tool rules; she starts acting in round 1.
  const context = await windowsBeforeFirstRound(runtime);
  const quickStart = mayAnswerQuickly(runtime.request);
  try {
    for (let round = 1; round <= maxRounds; round += 1) {
      const sink = createConversationToolSink();
      let text = '';
      for await (const chunk of await options.requestRound({ ...(context ? { context } : {}), extraMessages: messages.current(), ...(round === 1 && quickStart ? { quick: true } : {}), sink, tools })) {
        if (typeof chunk !== 'string' || !chunk) continue;
        // The second look's words are held back until it is known whether she acts.
        if (secondLook === 'asking') { text += chunk; continue; }
        if (!text) yield* breakAfter(lastText);
        text += chunk;
        lastText = text;
        yield chunk;
      }
      if (secondLook === 'asking') {
        secondLook = 'done';
        const acts = sink.toolCalls.length > 0 && !runtime.signal?.aborted && !sink.interrupted;
        pushFrontendRuntimeLog('对话循环', acts ? '回复没用工具，再问一次后她动手了' : '回复没用工具，再问一次后确认不需要');
        if (acts && text.trim()) {
          yield* breakAfter(lastText);
          lastText = text;
          yield text;
        }
      }
      if (runtime.signal?.aborted) return outcome.cancelled();
      if (sink.interrupted) return outcome.interrupted();
      if (!sink.toolCalls.length) {
        if (round === 1) traceRoundWithoutTools(tools.length, text);
        const question = round === 1 && secondLook === 'no' && tools.length > 0 && text.trim() ? secondLookQuestion(runtime.request, text) : null;
        if (!question) return outcome.answered();
        secondLook = 'asking';
        messages.addQuestion(text, question);
        continue;
      }
      outcome.roundStarted(round, sink.toolCalls);
      messages.addToolCalls(text, sink.toolCalls);
      const results = await runConversationToolCalls(runtime, sink.toolCalls);
      outcome.roundFinished(round, results);
      messages.addResults(results);
      logToolRound(round, sink.toolCalls, results);
      options.onToolRound?.({
        calls: sink.toolCalls.map((call) => ({ arguments: call.arguments, name: call.name })),
        results,
        round,
      });
      // Switching the chat model mid-reply: the next round would go to the new provider with the
      // old one's tool calls, which it rejects (Gemini wants its own thought signatures).
      const ending = results.find((result) => result.endsReply)?.endsReply;
      if (ending) {
        yield* breakAfter(lastText);
        yield ending;
        return outcome.ended('completed');
      }
    }
    outcome.ended('max-steps');
    yield '\n\n（这件事步骤太多，我先停在这里，你看看要不要换个说法再试。）';
  } catch (error) {
    outcome.failed();
    throw error;
  } finally {
    outcome.report();
  }
}
