import type { NeuralPersonaNodeType } from '../character-graph/neural-persona';
import { isCharacterMemoryKind, SHARED_MEMORY_MAX_LENGTH, type CharacterMemoryKind } from '../character-memory/characterMemoryTypes';
import { GROWTH_KINDS, type GrowthKind } from '../character-growth/growthRules';
import { isMemorySource, type MemorySource } from './memorySource';
import { normalizeAskWords } from './askWords';

/** Memory kinds a character may propose; all map onto neural persona node types. */
export const NEURAL_MEMORY_PROPOSAL_TYPES = [
  'experience',
  'preference',
  'relationship-influence',
  'emotional-tendency',
  'belief-or-viewpoint',
  'desire-or-goal',
  'concern-or-risk',
  // A small habit (character growth, 11-19).
  'style-tendency',
] as const satisfies readonly NeuralPersonaNodeType[];

export type NeuralMemoryProposalType = typeof NEURAL_MEMORY_PROPOSAL_TYPES[number];

export const NEURAL_MEMORY_PROPOSAL_TYPE_LABELS: Record<NeuralMemoryProposalType, string> = {
  'belief-or-viewpoint': '观点',
  'concern-or-risk': '担忧',
  'desire-or-goal': '目标',
  'emotional-tendency': '情绪记忆',
  experience: '经历',
  preference: '偏好',
  'relationship-influence': '关系',
  'style-tendency': '习惯',
};

/** A memory the character wants to keep, waiting for the user's approval. */
export interface NeuralMemoryProposal {
  /** Words the user would use to ask about it (askWords.ts), saved as tags so a question finds it. */
  askWords?: string[];
  content: string;
  createdAt: number;
  id: string;
  reason: string;
  roleId: string;
  /** 'shared' proposals go to the “关于你” memory every character knows; absent = this role's own memory. */
  scope?: 'shared';
  sharedKind?: CharacterMemoryKind;
  /** A shared memory this one supersedes: approving replaces it instead of adding a second one. */
  replacesSharedId?: string;
  sourceExcerpt: string;
  sourceMessageIds: string[];
  /** The private-chat session it came from (chat-sessions/sessionMemory.ts); none = main. */
  sessionId?: string;
  /**
   * Where it came from (memorySource.ts, 12-08). `name`: the character who said it. For 'web':
   * the site and page, and `checked`, the result of the three-search check of something she found
   * contested ('unclear' waits for the user).
   */
  origin?: { kind: MemorySource; name?: string; site?: string; url?: string; checked?: 'confirmed' | 'unclear' };
  type: NeuralMemoryProposalType;
  /** Short topic that groups it (memoryTopics.ts), given by the model when it proposed it. */
  topic?: string;
  /**
   * An old memory this one contradicts (memoryConflict.ts, 12-01): approving rewrites that
   * memory with the new content instead of adding a second, opposite one.
   */
  replacesNodeId?: string;
  /** Transient: the known memory the judging model says this one replaces (matched to a node right after). */
  replacesHint?: string;
  /** Transient: the judging model says this tells how that (planned) memory went. */
  outcomeHint?: boolean;
  /** The old memory's text, shown on the card. */
  replacesText?: string;
  /** The rewrite gives a past plan its ending (planOutcome.ts): the plan's day, e.g. 12月2日. */
  outcomeOfPlanDay?: string;
  /** A change she grew from her memories (src/character-growth): approved = part of her at once. */
  growth?: { evidenceNodeIds: string[]; kind: GrowthKind };
}

export const NEURAL_MEMORY_PROPOSAL_MAX_CONTENT_LENGTH = 160;
/** One for every character (关于你) may carry more details than one of her own. */
export const proposalMaxLength = (proposal: { scope?: unknown }) => (proposal.scope === 'shared' ? SHARED_MEMORY_MAX_LENGTH : NEURAL_MEMORY_PROPOSAL_MAX_CONTENT_LENGTH);
// Pending proposals per role; older ones drop off so the sidebar stays reviewable.
export const NEURAL_MEMORY_PROPOSAL_MAX_PENDING_PER_ROLE = 8;

function text(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, maxLength) : '';
}

export function isNeuralMemoryProposalType(value: unknown): value is NeuralMemoryProposalType {
  return NEURAL_MEMORY_PROPOSAL_TYPES.includes(value as NeuralMemoryProposalType);
}

function normalizeProposal(value: unknown): NeuralMemoryProposal | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const id = text(item.id, 128);
  const roleId = text(item.roleId, 256);
  const content = text(item.content, proposalMaxLength(item));
  if (!id || !roleId || !content) return null;
  const askWords = normalizeAskWords(item.askWords);
  return {
    ...(askWords.length ? { askWords } : {}),
    content,
    createdAt: Number.isFinite(item.createdAt) ? Number(item.createdAt) : 0,
    id,
    reason: text(item.reason, 200),
    roleId,
    ...(item.scope === 'shared' ? {
      scope: 'shared' as const,
      sharedKind: isCharacterMemoryKind(item.sharedKind) ? item.sharedKind : 'other' as const,
      ...(text(item.replacesSharedId, 128) ? { replacesSharedId: text(item.replacesSharedId, 128) } : {}),
    } : {}),
    sourceExcerpt: text(item.sourceExcerpt, 240),
    sourceMessageIds: Array.isArray(item.sourceMessageIds)
      ? item.sourceMessageIds.filter((entry): entry is string => typeof entry === 'string').slice(0, 8)
      : [],
    type: isNeuralMemoryProposalType(item.type) ? item.type : 'experience',
    // Kept through the config (until 12-01 these were dropped here, so a topic given on proposal was lost).
    ...(text(item.topic, 16) ? { topic: text(item.topic, 16) } : {}),
    ...(text(item.replacesNodeId, 256) ? { replacesNodeId: text(item.replacesNodeId, 256), replacesText: text(item.replacesText, NEURAL_MEMORY_PROPOSAL_MAX_CONTENT_LENGTH), ...(text(item.outcomeOfPlanDay, 20) ? { outcomeOfPlanDay: text(item.outcomeOfPlanDay, 20) } : {}) } : {}),
    ...normalizeGrowth(item.growth),
    ...normalizeOrigin(item.origin),
    // The private-chat session it came from (sessionMemory.ts): kept, or the memory lands in main.
    ...(text(item.sessionId, 64) ? { sessionId: text(item.sessionId, 64) } : {}),
  };
}

function normalizeOrigin(value: unknown): Pick<NeuralMemoryProposal, 'origin'> {
  if (!value || typeof value !== 'object') return {};
  const origin = value as Record<string, unknown>;
  if (!isMemorySource(origin.kind)) return {};
  if (origin.kind !== 'web') return { origin: { kind: origin.kind, ...(text(origin.name, 40) ? { name: text(origin.name, 40) } : {}) } };
  const checked: 'confirmed' | 'unclear' | undefined = origin.checked === 'confirmed' || origin.checked === 'unclear' ? origin.checked : undefined;
  return { origin: { kind: 'web', site: text(origin.site, 40), url: text(origin.url, 400), ...(checked ? { checked } : {}) } };
}

function normalizeGrowth(value: unknown) {
  if (!value || typeof value !== 'object') return {};
  const growth = value as Record<string, unknown>;
  const kind = GROWTH_KINDS.find((item) => item === growth.kind);
  const evidenceNodeIds = Array.isArray(growth.evidenceNodeIds) ? growth.evidenceNodeIds.filter((id): id is string => typeof id === 'string').slice(0, 6) : [];
  return kind ? { growth: { evidenceNodeIds, kind } } : {};
}

export function normalizeNeuralMemoryProposals(value: unknown): NeuralMemoryProposal[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.map(normalizeProposal).filter((proposal): proposal is NeuralMemoryProposal => {
    if (!proposal || seen.has(proposal.id)) return false;
    seen.add(proposal.id);
    return true;
  });
}

export function normalizedMemoryText(value: string) {
  return value.normalize('NFKC').replace(/[\s，。！？、,.!?；;：:"'“”‘’（）()]+/gu, '').toLocaleLowerCase();
}
