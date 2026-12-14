import { understandYesNo } from '../components/chat/yesNoAnswer';
import { useEffect, type MutableRefObject } from 'react';
import { listBackgroundTasks, startBackgroundTask } from '../agent/background/backgroundTasks';
import { desktopPetChatStore } from '../chatStore';
import { getDesktopPetSlot, getDesktopPetSlots } from '../multiPetRoster';
import { appendNeuralMemoryProposals } from '../neural-memory/neuralMemoryProposalConfig';
import type { NeuralMemoryProposal } from '../neural-memory/neuralMemoryProposalTypes';
import { readPersonaMode } from '../personaMode';
import { isPluginEnabledForPet } from '../plugins/pluginRoleAccess';
import { dailyBudgetOf } from './webLearningSettings';
import type { PetConfig, PetConfigUpdateHandler } from '../types';
import { awayRelayChannel, type PhoneChannel } from './phoneShare';
import { webLearningOfferStore, webLearningWake } from './webLearningOffer';
import { closeHerBrowserAfterUse } from '../agent/conversation/herBrowserAfterUse';
import {
  buildCompanionReactionInstruction, buildPlanInstruction, buildShareInstruction, chooseLearningDirection, OFFER_LIMITS,
  learningOfferBlockedBy, learningOfferNotes, parseLearningPlan, type LearningPlan,
} from './webLearningRules';
import { canLearnWith, runLearningSession } from './webLearningSession';
import { webLearningStore } from './webLearningStore';
import { askInCharacter, postLineAs, waitUntilQuiet } from './webLearningVoice';
import { crossCheckClaim } from './webLearningCrossCheck';
import { webMemorySource, type LearnedItem } from './webLearningCheckRules';
import { maybeGiveDailyLearningReport } from './webLearningDailyReport';

export const WEB_LEARNING_TASK_KIND = 'web-learning';
const SHARE_WAIT_MS = 3 * 60 * 1000;

/**
 * What she wants to look at this time: mostly a field she has not been to lately, sometimes a
 * thread from what she learned before, sometimes her own interests (chooseLearningDirection).
 */
export async function makeLearningPlan(config: PetConfig, petId: string, random: () => number = Math.random, interest = ''): Promise<LearningPlan | null> {
  const slot = getDesktopPetSlot(config, petId);
  if (!slot) return null;
  const past = webLearningStore.get().entries.filter((entry) => entry.petId === petId).sort((a, b) => a.startedAt - b.startedAt);
  // Her own wish from a wake decides; otherwise the old mix of new fields and follow-ups.
  const direction = interest.trim() ? { kind: 'own-interest' as const } : chooseLearningDirection(past, random);
  const recentTopics = past.slice(-4).map((entry) => `${entry.site}·${entry.topic}`);
  const companions = getDesktopPetSlots(config).filter((other) => other.id !== petId && other.personality.name.trim() && isWebLearningOnFor(other.id)).map((other) => ({ name: other.personality.name.trim(), petId: other.id }));
  const raw = await askInCharacter(config, petId, buildPlanInstruction({ companions: companions.map((item) => item.name), direction, interest, name: slot.personality.name, recentTopics, unreachable: webLearningStore.unreachableSites() }));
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
      // 12-04: she came back from 上网学习 and her browser stayed open (only replies closed it).
      closeHerBrowserAfterUse(configRef, { finished: true, why: 'web-learning' });
      // 12-08 (user): she remembers what she learned at once, marked as from the web; something
      // she found contested is checked three more times first (webLearningCheckRules.ts).
      // Only a 知识记忆人格 character stores memories; for the others there is nothing to check or report.
      const keepsMemories = readPersonaMode(slot.personality) === 'memory';
      const learned: LearnedItem[] = [];
      for (const memory of keepsMemories ? outcome.result.memories : []) {
        const check = memory.disputed
          ? (await crossCheckClaim({ claim: memory.content, config: () => configRef.current, personality: slot.personality, report, signal })).verdict
          : undefined;
        learned.push({ ...(check ? { check } : {}), content: memory.content, kept: check !== 'refuted' && check !== 'unclear', url: memory.url });
      }
      let memoriesProposed = 0;
      if (keepsMemories) {
        const proposals: NeuralMemoryProposal[] = outcome.result.memories.flatMap((memory, index) => {
          const check = learned[index]?.check;
          if (check === 'refuted') return [];
          return [{
            content: memory.content,
            createdAt: Date.now() + index,
            id: `web-${Date.now().toString(36)}-${index}`,
            origin: { kind: 'web' as const, site: plan.site, url: memory.url, ...(check ? { checked: check } : {}) },
            reason: `在${plan.site}上看到的${memory.why ? `：${memory.why}` : ''}`,
            roleId: petId,
            // Learned on her own, not in any conversation: the main session's.
            sessionId: 'main',
            sourceExcerpt: webMemorySource(memory.url, plan.site, check),
            sourceMessageIds: [],
            type: 'experience' as const,
          }];
        });
        const next = appendNeuralMemoryProposals(configRef.current, proposals);
        // One she already has, or one the user turned down before, is not added again: not news for the report.
        const added = new Set((next.neuralMemoryProposals ?? []).map((proposal) => proposal.id));
        const skipped = new Set(proposals.filter((proposal) => !added.has(proposal.id)).map((proposal) => proposal.content));
        for (let index = learned.length - 1; index >= 0; index -= 1) if (skipped.has(learned[index].content)) learned.splice(index, 1);
        if (next !== configRef.current) onUpdateConfig(next, { persist: true });
        memoriesProposed = proposals.length - skipped.size;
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
        ...(learned.length ? { learned } : {}),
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
 * Online learning. 12-05, user: it asked on a timer (every 90 minutes, and again when nobody
 * answered) — code, not her. Now she asks when she herself wants to go: it is one of her choices
 * when she wakes (useProactiveSpeech → webLearningWake). This hook only says when she may not
 * (learningOfferBlockedBy), turns her wish into a plan and her question, and starts the session on
 * a yes (pill or chat).
 */
export function useWebLearning(options: { configRef: MutableRefObject<PetConfig>; onUpdateConfig: PetConfigUpdateHandler }) {
  const { configRef, onUpdateConfig } = options;
  useEffect(() => {
    let disposed = false;
    let planning = false;
    const answer = (yes: boolean) => {
      const offer = webLearningOfferStore.get();
      if (!offer) return;
      webLearningOfferStore.set(null);
      if (!yes) { webLearningStore.markDeclined(); return; }
      const started = startLearningSession({ configRef, onUpdateConfig, petId: offer.petId, plan: offer.plan });
      if (!started.ok) postLineAs(offer.petId, offer.petName, started.text);
    };
    webLearningOfferStore.setAnswer(answer);
    // An open question is withdrawn quietly after a while; it still counts as unanswered (she
    // does not ask again until the user says something).
    const check = () => {
      const offer = webLearningOfferStore.get();
      if (offer && Date.now() - offer.askedAt > (offer.viaPhone ? OFFER_LIMITS.phoneOfferOpenMs : OFFER_LIMITS.offerOpenMs)) webLearningOfferStore.set(null);
      // The limit the user set, mirrored for the other windows (diary card, settings).
      webLearningStore.setBudget(dailyBudgetOf(configRef.current.settings));
      // Once a day: what she learned online and kept, so the user can stop a wrong one.
      void maybeGiveDailyLearningReport(configRef);
    };
    const blockedFor = (petId: string) => {
      const config = configRef.current;
      if (!canLearnWith(config)) return '上网学习要用 OpenAI 兼容接口的聊天模型';
      if (!isWebLearningOnFor(petId)) return '“上网学习”对她是关着的';
      const busy = planning || Boolean(webLearningOfferStore.get()) || listBackgroundTasks().some((task) => task.kind === WEB_LEARNING_TASK_KIND);
      return learningOfferBlockedBy({ budget: webLearningStore.budget(), busy, spentToday: webLearningStore.spentOn() });
    };
    const notesFor = () => {
      const lastUser = [...desktopPetChatStore.getState().messages].reverse().find((message) => message.role === 'user');
      const state = webLearningStore.get();
      return learningOfferNotes({ lastDeclinedAt: state.lastDeclinedAt, lastOfferAt: state.lastOfferAt, lastUserMessageAt: lastUser?.createdAt ?? 0, now: Date.now(), offersToday: webLearningStore.offersOn() });
    };
    const ask = async (petId: string, interest: string) => {
      const blocked = blockedFor(petId);
      if (blocked) return blocked;
      const slot = getDesktopPetSlot(configRef.current, petId);
      if (!slot) return '找不到这个角色';
      planning = true;
      webLearningStore.markOffered();
      try {
        const plan = await makeLearningPlan(configRef.current, petId, Math.random, interest);
        if (disposed || !plan) return '想去哪儿没想好（计划没生成出来）';
        const name = slot.personality.name;
        postLineAs(petId, name, plan.ask);
        // Away from the computer: the phone relay carries her question there; a reply comes into the chat and answers it.
        const viaPhone = await awayRelayChannel();
        webLearningOfferStore.set({ askedAt: Date.now(), petId, petName: name, plan, ...(viaPhone ? { viaPhone } : {}) });
        return null;
      } catch (error) {
        return `没问成：${error instanceof Error ? error.message : String(error)}`;
      } finally {
        planning = false;
      }
    };
    webLearningWake.set({ ask, blockedFor, notesFor });
    const timer = window.setInterval(check, OFFER_LIMITS.checkEveryMs);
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
      webLearningWake.set(null);
    };
  }, [configRef, onUpdateConfig]);
}
