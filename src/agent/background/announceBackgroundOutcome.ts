import { desktopPetChatStore } from '../../chatStore';
import { isPhoneOnlyTurn, noteReplyOrigin, type PhoneTurn } from '../../phone-channel/phoneTurn';
import { buildScopedChatHistory } from '../../components/chat/chatScopedContextUtils';
import { settingsForPet } from '../../settings/apiProfiles';
import { createChatMessageId } from '../../components/chat/multiPetChat';
import { pushFrontendRuntimeLog } from '../../frontendRuntimeLogger';
import { speakCompanionLine } from '../../life-companion/companionLineSpeech';
import { getDesktopPetSlot } from '../../multiPetRoster';
import type { DesktopPetChatMode, PetConfig } from '../../types';

// When a background job ends (a drawing is ready, or it failed) the character who started it
// says so in her own words, like a reminder that comes due: bubble, voice and a chat line.
// The chat line also reaches QQ / WeChat when the user is talking from the phone.
// 12-05, user: after a task she sounded like a different person, then went back to the story.
// The line was written with no conversation at all; now it sees the last turns of this chat, so
// it carries on in the same scene, tone and way of addressing the user.
const HISTORY_TURNS = 8;

const LINE_TIMEOUT_MS = 25_000;
/** If she is in the middle of saying something, wait for that first, at most this long. */
const MAX_WAIT_FOR_IDLE_MS = 60_000;

async function waitUntilQuiet() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < MAX_WAIT_FOR_IDLE_MS) {
    const chat = desktopPetChatStore.getState();
    if (!chat.isTyping && !chat.isSpeaking) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function composeLine(config: PetConfig, petId: string, chatMode: DesktopPetChatMode, title: string, outcome: { ok: boolean; text: string }) {
  const personality = getDesktopPetSlot(config, petId)?.personality ?? config.personality;
  const prompt = [
    '这是你自己要主动对用户说的话，不是用户发来的消息。',
    `刚才你在后台做的事：${title}`,
    `结果：${outcome.text}`,
    outcome.ok
      ? '用你平时的语气，一两句话告诉用户做好了（是图就让用户看看）。'
      : '用你平时的语气，一两句话告诉用户结果：结果里写了接下来要用户做什么，就照着请用户去做；否则说没做成的原因，问要不要再试。',
    '接着你们刚才的对话说：场景、称呼、语气都和刚才一样，像同一段对话里自然想起来的事，不要换成另一种口吻。',
    '不要提到系统、工具、后台任务这些词。',
  ].join('\n');
  const history = buildScopedChatHistory(desktopPetChatStore.getState().messages, chatMode, petId).slice(-HISTORY_TURNS);
  // The model now and then answers with nothing ("没有读取到可用的回复文本", 12-01): one more try
  // before the fixed sentence.
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { getPetResponseStrict } = await import('../../services/geminiService');
      const response = (await getPetResponseStrict(history, prompt, personality, { ...settingsForPet(config.settings, petId), webSearchEnabled: false }, 'block', [], AbortSignal.timeout(LINE_TIMEOUT_MS))).trim();
      if (response) return response;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  pushFrontendRuntimeLog('后台任务', '用角色口吻说结果失败，改用固定句子', { error: lastError || 'empty reply' });
  return '';
}

export async function announceBackgroundOutcome(options: {
  chatMode: DesktopPetChatMode;
  config: PetConfig;
  outcome: { ok: boolean; text: string };
  petId: string;
  petName: string;
  /** Asked for on the phone: the result goes back there. */
  phoneTurn?: PhoneTurn;
  title: string;
}) {
  const { chatMode, config, outcome, petId, petName, title } = options;
  const line = (await composeLine(config, petId, chatMode, title, outcome)) || (outcome.ok ? '好了，你看看～' : `没做成：${outcome.text}`);
  await waitUntilQuiet();
  const id = createChatMessageId(`background-${petId}`);
  if (options.phoneTurn) noteReplyOrigin(id, options.phoneTurn);
  desktopPetChatStore.addMessage({
    chatMode,
    createdAt: Date.now(),
    id,
    petId,
    petName,
    role: 'model',
    text: line,
  });
  if (!isPhoneOnlyTurn(options.phoneTurn)) speakCompanionLine(line, petId);
  pushFrontendRuntimeLog('后台任务', `${petName} 说了后台任务的结果`, { ok: outcome.ok, title });
}
