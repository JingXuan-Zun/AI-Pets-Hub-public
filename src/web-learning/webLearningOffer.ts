import { useSyncExternalStore } from 'react';
import type { PhoneChannel } from './phoneShare';
import type { LearningPlan } from './webLearningRules';

/** Her open question “我想去B站刷一会儿视频区…可以吗？”, waiting for the user's yes / no (pill or chat). */
export interface LearningOffer {
  askedAt: number;
  petId: string;
  petName: string;
  plan: LearningPlan;
  /** Also asked on the phone (the user was away): stays open longer. */
  viaPhone?: PhoneChannel;
}

const listeners = new Set<() => void>();
let offer: LearningOffer | null = null;
let answer: (yes: boolean) => void = () => undefined;

export const webLearningOfferStore = {
  get: () => offer,
  set(next: LearningOffer | null) {
    if (offer === next) return;
    offer = next;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  /** Registered by the runtime hook; the pill only calls answer(). */
  setAnswer(next: (yes: boolean) => void) { answer = next; },
  answer: (yes: boolean) => answer(yes),
};

/**
 * Her wakes (useProactiveSpeech) ask here; useWebLearning answers. blockedFor: why she may not
 * ask now (null = she may). ask: plans with her own wish and asks the user; null when asked,
 * otherwise why not.
 */
interface WakeLearning {
  ask: (petId: string, interest: string) => Promise<string | null>;
  blockedFor: (petId: string) => string | null;
  /** Facts about her last asks (unanswered, said no, how many today), for her to weigh. */
  notesFor: (petId: string) => string[];
}
let wakeLearning: WakeLearning | null = null;
const NOT_RUNNING = '上网学习没有开';

export const webLearningWake = {
  set(next: WakeLearning | null) { wakeLearning = next; },
  blockedFor: (petId: string) => (wakeLearning ? wakeLearning.blockedFor(petId) : NOT_RUNNING),
  ask: (petId: string, interest: string) => (wakeLearning ? wakeLearning.ask(petId, interest) : Promise.resolve(NOT_RUNNING)),
  notesFor: (petId: string) => (wakeLearning ? wakeLearning.notesFor(petId) : []),
};

export function useWebLearningOffer() {
  return useSyncExternalStore(webLearningOfferStore.subscribe, webLearningOfferStore.get, webLearningOfferStore.get);
}
