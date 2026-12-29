// "What is on her mind" — the cognition layer (docs/cognition-layer-design-20261106.md).
// One small state per character: a mood, up to three concerns that build up charge and leak
// over time, and who she wants to talk to. It shapes who speaks in group chat, gives her
// replies a thread, and (phase 2) decides when she speaks first.

/** Rules read from her persona once, before anything changes (user, 2026-11-06). */
export interface CognitionBaseline {
  /** Persona rules about her feelings that always hold, e.g. "对用户的好感永远最高，只增不减". */
  rules: string[];
  /** Her persona says her feelings toward the user never turn cold: updates that would, are dropped. */
  neverNegativeTowardUser: boolean;
  /** The mood she falls back to when nothing is going on. */
  defaultMood: string;
}

export interface CognitionMood {
  label: string;
  /** 0–1. */
  intensity: number;
}

export interface CognitionConcern {
  id: string;
  /** What she keeps thinking about, in her own frame, one sentence. */
  text: string;
  /** 'user', another character's name, or null. */
  about: string | null;
  /** Words that, when they come up, remind her of it. */
  keywords: string[];
  /** 0–100 at `chargedAt`; leaks over time (see effectiveCharge). */
  charge: number;
  chargedAt: number;
  createdAt: number;
  /** When she last brought it up herself. */
  mentionedAt?: number;
  /** Replies it was put in front of her since she last brought it up (see CONCERN_REST_MS). */
  shownCount?: number;
  /** When she last said it herself, how often without the user taking it up, and until when it rests (concernRaising.ts). */
  saidAt?: number;
  tries?: number;
  restUntil?: number;
}

/** Said twice and not taken up: off her mind, and not to come back in other words. */
export interface LetGoConcern {
  at: number;
  keywords: string[];
  text: string;
}

export interface CharacterCognition {
  roleId: string;
  baseline: CognitionBaseline;
  mood: CognitionMood;
  concerns: CognitionConcern[];
  letGo?: LetGoConcern[];
  /** Who she wants to talk to and why; null when nobody in particular. */
  toward: { target: string; why: string } | null;
  initializedAt: number;
  updatedAt: number;
  /** Plain-language note of the last change, for the panel ("和你聊完比赛的事"). */
  lastChange?: string;
}

export const MAX_CONCERNS = 3;
/** A concern's charge halves in this time when nothing feeds it. */
export const CONCERN_HALF_LIFE_MS = 8 * 60 * 60 * 1000;
/**
 * 12-04, user: when they did not answer, or answered vaguely, she brought the same thing up in
 * every reply. Once it was in front of her for CONCERN_SHOWN_LIMIT replies, it rests this long: not
 * put in her replies, and the user's answer does not feed it. If the user brings it up again
 * themselves, the conversation itself carries it.
 */
export const CONCERN_REST_MS = 3 * 60 * 60 * 1000;
/** 12-28: three hours was not enough for something she did say: the same thing came five times in four days. */
export const CONCERN_SAID_REST_MS = 24 * 60 * 60 * 1000;
/** Let go of: the same topic is not picked up again for this long. */
export const CONCERN_LET_GO_MS = 7 * 24 * 60 * 60 * 1000;
export const CONCERN_SHOWN_LIMIT = 2;
