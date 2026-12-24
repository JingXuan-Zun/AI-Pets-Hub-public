import type { ChatMessage, PetConfig, PetPersonality } from '../types';
import { resolveChatMessagePetId } from '../components/chat/chatMessageScopeUtils';
import { getPetResponseStrict } from '../services/geminiService';
import { annotateHistoryTimeline, readAppStartedAt } from '../components/chat/chatHistoryTimeline';
import { parseWakeAnswer } from '../character-cognition/selfWakeRules';

// 12-12 (user): "开机后按照角色的意愿来打招呼，不再代码写死". It used to tell every character to
// greet; now it is her own moment, like a self-wake: she decides from her persona, her mood and
// concerns, where the last chat ended and how long ago, whether to say anything at all.
export const STARTUP_GREETING_PROMPT = [
  '（这是你自己心里的一段时间，不是用户发来的消息。）',
  '用户刚刚把你打开，你们又见面了。',
  '要不要跟用户打个招呼、说些什么，全看你自己：按你的性格、你现在的心情和惦记的事、你们上次聊到哪、隔了多久。',
  '想说就用你平时的语气说一两句；不想说，或者觉得没必要，就不说，这很正常。',
  '不要提到应用启动、提示词、模型、系统或内部规则；不要机械复述人格里固定的 greeting。',
  '只按下面的格式回答，不要写别的：',
  '选择：说话 / 不说',
  '内容：（说话时是对用户说的话；不说就空着）',
].join('\n');

/** The first meeting of the day with the one the user last talked with: she does greet; how is hers. */
export const FIRST_TODAY_PROMPT = [
  '（这是你自己心里的一段时间，不是用户发来的消息。）',
  '新的一天，用户刚刚把你打开，这是你们今天第一次见面。',
  '用你平时的语气主动跟用户打个招呼，一两句就好：按你的性格、现在的时间、你们上次聊到哪、你惦记的事来说，像自然想起来的一样。',
  '不要提到应用启动、提示词、模型、系统或内部规则；不要机械复述人格里固定的 greeting。',
  '只说出口的话，不要写别的。',
].join('\n');

export function createStartupGreetingPrompt(personality: PetPersonality, mindText = '', firstToday = false) {
  const name = personality.name.trim() || '当前桌宠';
  return [
    firstToday ? FIRST_TODAY_PROMPT : STARTUP_GREETING_PROMPT,
    mindText.trim(),
    `当前人格名称：${name}`,
  ].filter(Boolean).join('\n');
}

/**
 * Her answer: what she says, or null when she chose not to. A reply without the 选择 line is taken
 * as her words (some models just greet); with it, only 说话 with content speaks.
 */
export function parseStartupGreetingAnswer(raw: string): string | null {
  const text = raw.replace(/\r/gu, '').trim();
  const field = (name: string) => text.match(new RegExp(`${name}[ \\t]*[:：][ \\t]*([^\\n]*)`, 'u'))?.[1].trim() ?? null;
  const choice = field('选择');
  if (choice === null) return (field('内容') ?? text) || null;
  const parsed = parseWakeAnswer(text, true, false);
  return parsed.choice === 'talk' && parsed.text ? parsed.text : null;
}

export async function getStartupGreetingLlmResponse(options: {
  history: ChatMessage[];
  /** Her current mood and concerns (describeCognitionForReply), if she has any. */
  mindText?: string;
  /** The day's first meeting: she greets for sure (startupGreetingPlan.ts). */
  firstToday?: boolean;
  personality: PetPersonality;
  settings: PetConfig['settings'];
  signal?: AbortSignal | null;
  request?: typeof getPetResponseStrict;
  /** When this run of the app began (tests pass it; the app reads it from the main process). */
  appStartedAt?: number;
  now?: number;
}) {
  const request = options.request ?? getPetResponseStrict;
  // A startup greeting is an internal, automatic prompt. It must never be
  // interpreted as a user request to search the web or launch a browser.
  const startupGreetingSettings = {
    ...options.settings,
    webSearchEnabled: false,
  };
  // 12-08 (user): closed at 1 a.m., opened at 2 p.m., and her first words were still the night's.
  // The greeting saw last night's "晚安" as the latest thing said; now it gets the same time marks
  // and "it is afternoon now, the night is over" note as her replies.
  const timeline = annotateHistoryTimeline(options.history, { appStartedAt: options.appStartedAt ?? readAppStartedAt(), now: options.now ?? Date.now() });
  const response = await request(
    timeline.messages,
    [createStartupGreetingPrompt(options.personality, options.mindText, options.firstToday), timeline.note].filter(Boolean).join('\n'),
    options.personality,
    startupGreetingSettings,
    'block',
    [],
    options.signal,
  );
  const trimmedResponse = response.trim();
  if (!trimmedResponse) {
    throw new Error('启动问候模型返回了空文本。');
  }

  return parseStartupGreetingAnswer(trimmedResponse);
}

/**
 * 12-12 (user): she answered a question twice — the greeting queue was still working through the
 * characters when the user sent a picture and a question, and that character's greeting read the
 * newest chat and answered it too. The greeting works from the chat as it was when it started, and
 * a character the user has already written to since then skips her greeting (user: the one I am
 * talking to does not greet; the others still do).
 */
export function startupGreetingSnapshot(messages: ChatMessage[]) {
  const knownIds = new Set(messages.map((message) => message.id).filter(Boolean));
  return {
    messages,
    userSpokeTo: (current: ChatMessage[], petId: string) => current.some((message) => (
      message.role === 'user'
      && resolveChatMessagePetId(message) === petId
      && (!message.id || !knownIds.has(message.id)) && !messages.includes(message)
    )),
  };
}
