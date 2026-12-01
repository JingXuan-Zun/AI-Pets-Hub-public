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

export function useWebLearningOffer() {
  return useSyncExternalStore(webLearningOfferStore.subscribe, webLearningOfferStore.get, webLearningOfferStore.get);
}
