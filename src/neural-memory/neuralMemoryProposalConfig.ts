import { currentChatSessionId } from '../chat-sessions/chatSessionRuntime';
import { MAIN_CHAT_SESSION_ID } from '../chat-sessions/chatSessions';
import type { PetConfig } from '../types';
import {
  NEURAL_MEMORY_PROPOSAL_MAX_PENDING_PER_ROLE,
  normalizedMemoryText,
  type NeuralMemoryProposal,
} from './neuralMemoryProposalTypes';

export function listNeuralMemoryProposals(config: PetConfig, roleId?: string) {
  const proposals = config.neuralMemoryProposals ?? [];
  return roleId ? proposals.filter((proposal) => proposal.roleId === roleId) : proposals;
}

export function appendNeuralMemoryProposals(
  config: PetConfig,
  incoming: NeuralMemoryProposal[],
): PetConfig {
  if (!incoming.length) return config;
  // Learned in a side session: it stays that session's (sessionMemory.ts). Main is left untagged.
  incoming = incoming.map((proposal) => {
    if (proposal.sessionId) return proposal.sessionId === MAIN_CHAT_SESSION_ID ? { ...proposal, sessionId: undefined } : proposal;
    const session = currentChatSessionId(proposal.roleId);
    return session === MAIN_CHAT_SESSION_ID ? proposal : { ...proposal, sessionId: session };
  });
  const existing = listNeuralMemoryProposals(config);
  const fingerprints = new Set(existing.map((proposal) => (
    `${proposal.roleId}\u0000${normalizedMemoryText(proposal.content)}`
  )));
  const fresh = incoming.filter((proposal) => {
    const key = `${proposal.roleId}\u0000${normalizedMemoryText(proposal.content)}`;
    if (fingerprints.has(key) || isDeclinedMemory(config, proposal.roleId, proposal.content)) return false;
    fingerprints.add(key);
    return true;
  });
  if (!fresh.length) return config;
  const merged = [...existing, ...fresh];
  // Keep only the newest pending proposals per role.
  const keptIds = new Set<string>();
  const countByRole = new Map<string, number>();
  [...merged].sort((left, right) => right.createdAt - left.createdAt).forEach((proposal) => {
    const count = countByRole.get(proposal.roleId) ?? 0;
    if (count >= NEURAL_MEMORY_PROPOSAL_MAX_PENDING_PER_ROLE) return;
    countByRole.set(proposal.roleId, count + 1);
    keptIds.add(proposal.id);
  });
  return { ...config, neuralMemoryProposals: merged.filter((proposal) => keptIds.has(proposal.id)) };
}

export function removeNeuralMemoryProposal(config: PetConfig, proposalId: string): PetConfig {
  const existing = listNeuralMemoryProposals(config);
  if (!existing.some((proposal) => proposal.id === proposalId)) return config;
  return { ...config, neuralMemoryProposals: existing.filter((proposal) => proposal.id !== proposalId) };
}

// Declined proposals (2026-12-01, learned from DuduLove Memory: a memory the user turned down
// never comes back). Kept 90 days, at most 60 per character; matched by normalized text.
const DECLINED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const DECLINED_MAX_PER_ROLE = 60;

export function listDeclinedMemoryProposals(config: PetConfig, roleId: string, now = Date.now()) {
  return (config.declinedMemoryProposals ?? []).filter((item) => item.roleId === roleId && now - item.at < DECLINED_KEEP_MS);
}

/** The user said no: the proposal goes, and is remembered as declined. */
export function declineNeuralMemoryProposal(config: PetConfig, proposal: NeuralMemoryProposal, now = Date.now()): PetConfig {
  const without = removeNeuralMemoryProposal(config, proposal.id);
  const kept = (config.declinedMemoryProposals ?? []).filter((item) => now - item.at < DECLINED_KEEP_MS
    && !(item.roleId === proposal.roleId && normalizedMemoryText(item.content) === normalizedMemoryText(proposal.content)));
  const mine = kept.filter((item) => item.roleId === proposal.roleId).slice(-(DECLINED_MAX_PER_ROLE - 1));
  const others = kept.filter((item) => item.roleId !== proposal.roleId);
  return { ...without, declinedMemoryProposals: [...others, ...mine, { at: now, content: proposal.content, roleId: proposal.roleId }] };
}

export function isDeclinedMemory(config: PetConfig, roleId: string, content: string, now = Date.now()) {
  const key = normalizedMemoryText(content);
  return Boolean(key) && listDeclinedMemoryProposals(config, roleId, now).some((item) => normalizedMemoryText(item.content) === key);
}
