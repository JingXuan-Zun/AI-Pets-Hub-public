import { understandYesNo } from '../components/chat/yesNoAnswer';
import { useEffect, type MutableRefObject } from 'react';
import { listBackgroundTasks, startBackgroundTask } from '../agent/background/backgroundTasks';
import { desktopPetChatStore } from '../chatStore';
import { buildScopedChatHistory } from '../components/chat/chatScopedContextUtils';
import { createChatMessageId } from '../components/chat/multiPetChat';
import { resolveLifeCompanionPromptTarget } from '../life-companion/companionLineTarget';
import { speakCompanionLine } from '../life-companion/companionLineSpeech';
import { getDesktopPetSlot, getDesktopPetSlots } from '../multiPetRoster';
import { appendNeuralMemoryProposals } from '../neural-memory/neuralMemoryProposalConfig';
import type { NeuralMemoryProposal } from '../neural-memory/neuralMemoryProposalTypes';
import { readPersonaMode } from '../personaMode';
import { isPluginEnabledForPet } from '../plugins/pluginRoleAccess';
import { dailyBudgetOf } from './webLearningSettings';
import type { PetConfig, PetConfigUpdateHandler } from '../types';
import { awayRelayChannel, type PhoneChannel } from './phoneShare';
import { webLearningOfferStore } from './webLearningOffer';
import {
  buildCompanionReactionInstruction, buildPlanInstruction, buildShareInstruction, chooseLearningDirection, estimateCostFromText, OFFER_LIMITS,
  parseLearningPlan, shouldOfferLearning, type LearningPlan,
} from './webLearningRules';
import { canLearnWith, runLearningSession } from './webLearningSession';
import { webLearningStore } from './webLearningStore';

export const WEB_LEARNING_TASK_KIND = 'web-learning';
const SHARE_WAIT_MS = 3 * 60 * 1000;

/**
 * A line in her own private chat (not the active character's), spoken in her voice. An invited
 * character speaks inside the learner's chat (scopePetId), right under her report.
 */
function postLineAs(petId: string, petName: string, text: string, scopePetId?: string) {
  desktopPetChatStore.addMessage({ chatMode: 'single', id: createChatMessageId(`web-learning-${petId}`), petId, petName, role: 'model', text, ...(scopePetId && scopePetId !== petId ? { scopePetId } : {}) });
  speakCompanionLine(text, petId);
}

async function waitUntilQuiet(maxMs: number) {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    const chat = desktopPetChatStore.getState();
    if (!chat.isTyping && !chat.isSpeaking) return;
    await new Promise((resolve) => { window.setTimeout(resolve, 2000); });
  }
}

async function askInCharacter(config: PetConfig, petId: string, instruction: string) {
  const slot = getDesktopPetSlot(config, petId);
  const history = buildScopedChatHistory(desktopPetChatStore.getState().messages, 'single', petId).slice(-6);
  const { getPetResponseStrict } = await import('../services/geminiService');
  const reply = await getPetResponseStrict(history, instruction, slot?.personality ?? config.personality, { ...config.settings, webSearchEnabled: false }, 'block', [], AbortSignal.timeout(60_000));
  webLearningStore.addSpend(estimateCostFromText(instruction.length + 4000, reply.length));
  return reply.trim();
}

/**
 * What she wants to look at this time: mostly a field she has not been to lately, sometimes a
 * thread from what she learned before, sometimes her own interests (chooseLearningDirection).
 */
export async function makeLearningPlan(config: PetConfig, petId: string, random: () => number = Math.random): Promise<LearningPlan | null> {
  const slot = getDesktopPetSlot(config, petId);
  if (!slot) return null;
  const past = webLearningStore.get().entries.filter((entry) => entry.petId === petId).sort((a, b) => a.startedAt - b.startedAt);
  const direction = chooseLearningDirection(past, random);
  const recentTopics = past.slice(-4).map((entry) => `${entry.site}·${entry.topic}`);
  const companions = getDesktopPetSlots(config).filter((other) => other.id !== petId && other.personality.name.trim() && isWebLearningOnFor(other.id)).map((other) => ({ name: other.personality.name.trim(), petId: other.id }));
  const raw = await askInCharacter(config, petId, buildPlanInstruction({ companions: companions.map((item) => item.name), direction, name: slot.personality.name, recentTopics, unreachable: webLearningStore.unreachableSites() }));
  return parseLearningPlan(raw, direction, companions);
}

/**
 * Starts a session the user agreed to (pill, chat yes, or the capability's card). Runs in the
 * background; afterwards she tells the user what she found (links kept), memories she wants to
 * keep become proposals (知识记忆人格 characters), and the diary gets an entry.
 */
export const WEB_LEARNING_PLUGIN_ID = 'native:web-learning';

/** The 上网学习 plugin is on for this character (plugin market, per character; on by default). */
export function isWebLearningOnFor(petId: string) {
  return isPluginEnabledForPet(WEB_LEARNING_PLUGIN_ID, petId, true);
}

export function startLearningSession(options: {
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
  petId: string;
  plan: LearningPlan;
}) {
  const { configRef, onUpdateConfig, petId, plan } = options;
  const slot = getDesktopPetSlot(configRef.current, petId);
  if (!slot) return { ok: false as const, text: '找不到这个角色。' };
  if (!isWebLearningOnFor(petId)) return { ok: false as const, text: '“上网学习”插件对这个角色是关着的（设置 → 扩展 → 插件里可以打开）。' };
  webLearningStore.setBudget(dailyBudgetOf(configRef.current.settings));
  if (!canLearnWith(configRef.current)) return { ok: false as const, text: '上网学习要用 OpenAI 兼容接口的聊天模型。' };
  if (webLearningStore.leftToday() <= 0) return { ok: false as const, text: `今天的学习额度（¥${webLearningStore.budget()}，所有角色合计）用完了，明天再去。` };
  const name = slot.personality.name;
  const started = startBackgroundTask({
    kind: WEB_LEARNING_TASK_KIND,
    onEnd: () => undefined,
    petId,
    run: async (signal, report) => {
      const startedAt = Date.now();
      const outcome = await runLearningSession({ config: () => configRef.current, personality: slot.personality, plan, report, signal });
      let memoriesProposed = 0;
      if (outcome.result.memories.length && readPersonaMode(slot.personality) === 'memory') {
        const proposals: NeuralMemoryProposal[] = outcome.result.memories.map((memory, index) => ({
          content: memory.content,
          createdAt: Date.now() + index,
          id: `web-${Date.now().toString(36)}-${index}`,
          reason: `在${plan.site}上看到的${memory.why ? `：${memory.why}` : ''}`,
          roleId: petId,
          sourceExcerpt: `来自网上：${memory.url || plan.site}`,
          sourceMessageIds: [],
          type: 'experience',
        }));
        onUpdateConfig(appendNeuralMemoryProposals(configRef.current, proposals), { persist: true });
        memoriesProposed = proposals.length;
      }
      let summary = outcome.result.summary;
      let sentTo: PhoneChannel | null = null;
      if (outcome.status === 'done' && (outcome.result.summary || outcome.result.shares.length)) {
        await waitUntilQuiet(SHARE_WAIT_MS);
        try {
          const line = await askInCharacter(configRef.current, petId, buildShareInstruction({ plan, result: outcome.result }));
          if (line) {
            postLineAs(petId, name, line);
            // Away from the computer: the phone relay carries the chat line there (WeChat, else QQ).
            sentTo = await awayRelayChannel();
          }
          // Those she brought along react in their own way, inside her chat.
          for (const companion of plan.invite ?? []) {
            const other = getDesktopPetSlot(configRef.current, companion.petId);
            if (!other) continue;
            await waitUntilQuiet(SHARE_WAIT_MS);
            try {
              const reaction = await askInCharacter(configRef.current, companion.petId, buildCompanionReactionInstruction({ learnerName: name, plan, result: outcome.result }));
              if (reaction) postLineAs(companion.petId, other.personality.name, reaction, petId);
            } catch { /* one quiet companion is fine */ }
          }
        } catch { /* the diary still has it */ }
      } else if (outcome.status !== 'done') {
        summary = `${summary ? `${summary}（` : ''}${outcome.note}${summary ? '）' : ''}`;
      }
      webLearningStore.addEntry({
        costYuan: Math.round(outcome.cost * 1000) / 1000,
        ...(plan.direction ? { direction: plan.direction } : {}),
        ...(plan.field ? { field: plan.field } : {}),
        endedAt: Date.now(),
        id: `learn-${startedAt.toString(36)}`,
        ...(plan.invite?.length ? { invited: plan.invite.map((item) => item.name) } : {}),
        memoriesProposed,
        pages: outcome.result.pages,
        ...(sentTo ? { sentTo } : {}),
        petId,
        petName: name,
        shares: outcome.result.shares,
        site: plan.site,
        startedAt,
        status: outcome.status,
        summary: summary || '这次没看到什么特别的。',
        topic: plan.topic,
      });
      return { ok: outcome.status === 'done', text: outcome.status === 'done' ? `${name}学习回来了` : outcome.note };
    },
    title: `${name}${plan.invite?.length ? `和${plan.invite.map((item) => item.name).join('、')}` : ''}在${plan.site}学习`,
  });
  if ('busy' in started) return { ok: false as const, text: `已经有人在上网学习（${started.busy.title}），等这次结束再去。` };
  return { ok: true as const, text: `${name}去${plan.site}学习了：${plan.topic}。看完会回来告诉你。` };
}

/**
 * Online learning: now and then (not while the user is chatting, ¥3 a day left) the character
 * the user talks to asks to go and learn something; a yes (pill or chat) starts it.
 */
export function useWebLearning(options: { configRef: MutableRefObject<PetConfig>; onUpdateConfig: PetConfigUpdateHandler }) {
  const { configRef, onUpdateConfig } = options;
  useEffect(() => {
    let disposed = false;
    let planning = false;
    // Just started counts as just active: the first offer comes no sooner than the quiet time.
    const mountedAt = Date.now();
    const answer = (yes: boolean) => {
      const offer = webLearningOfferStore.get();
      if (!offer) return;
      webLearningOfferStore.set(null);
      if (!yes) { webLearningStore.markDeclined(); return; }
      const started = startLearningSession({ configRef, onUpdateConfig, petId: offer.petId, plan: offer.plan });
      if (!started.ok) postLineAs(offer.petId, offer.petName, started.text);
    };
    webLearningOfferStore.setAnswer(answer);
    const check = async () => {
      const offer = webLearningOfferStore.get();
      if (offer && Date.now() - offer.askedAt > (offer.viaPhone ? OFFER_LIMITS.phoneOfferOpenMs : OFFER_LIMITS.offerOpenMs)) webLearningOfferStore.set(null);
      const config = configRef.current;
      // The limit the user set, mirrored for the other windows (diary card, settings).
      webLearningStore.setBudget(dailyBudgetOf(config.settings));
      if (planning || offer || !canLearnWith(config)) return;
      const chat = desktopPetChatStore.getState();
      const lastUser = [...chat.messages].reverse().find((message) => message.role === 'user');
      const state = webLearningStore.get();
      const busy = chat.isTyping || chat.isSpeaking || chat.chatMode !== 'single' || listBackgroundTasks().some((task) => task.kind === WEB_LEARNING_TASK_KIND);
      if (!shouldOfferLearning({ busy, lastDeclinedAt: state.lastDeclinedAt, lastOfferAt: state.lastOfferAt, lastUserMessageAt: Math.max(lastUser?.createdAt ?? 0, mountedAt), budget: webLearningStore.budget(), now: Date.now(), spentToday: webLearningStore.spentOn() })) return;
      // The plugin switched off for the character the user talks to: she does not ask (and no wait starts).
      if (!isWebLearningOnFor(resolveLifeCompanionPromptTarget(config).petId)) return;
      planning = true;
      webLearningStore.markOffered();
      try {
        const target = resolveLifeCompanionPromptTarget(config);
        const plan = await makeLearningPlan(config, target.petId);
        if (disposed || !plan) return;
        postLineAs(target.petId, target.petName, plan.ask);
        // Away from the computer: the phone relay carries her question there; a reply comes into the chat and answers it.
        const viaPhone = await awayRelayChannel();
        webLearningOfferStore.set({ askedAt: Date.now(), petId: target.petId, petName: target.petName, plan, ...(viaPhone ? { viaPhone } : {}) });
      } catch { /* try again at the next offer time */ } finally {
        planning = false;
      }
    };
    const timer = window.setInterval(() => { void check(); }, OFFER_LIMITS.checkEveryMs);
    // A yes / no typed (or said) in chat while she is asking.
    let lastSeenId = desktopPetChatStore.getState().messages.at(-1)?.id;
    const unsubscribe = desktopPetChatStore.subscribe(() => {
      const latest = desktopPetChatStore.getState().messages.at(-1);
      if (!latest || latest.id === lastSeenId) return;
      lastSeenId = latest.id;
      const offer = webLearningOfferStore.get();
      if (latest.role !== 'user' || !offer) return;
      // The shared yes / no (words, then the model): "可以，不过早点回来跟我说" is a yes too.
      void understandYesNo(offer.plan.ask, latest.text, configRef.current.settings, { allowDay: false }).then((verdict) => {
        if (verdict && webLearningOfferStore.get() === offer) answer(verdict !== 'no');
      });
    });
    return () => {
      disposed = true;
      window.clearInterval(timer);
      unsubscribe();
      webLearningOfferStore.setAnswer(() => undefined);
    };
  }, [configRef, onUpdateConfig]);
}
