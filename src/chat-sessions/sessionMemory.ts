// Memory per session (12-11, user: "各会话独立"). A side session sees the main session's memories
// (the shared past) plus its own; what it learns never reaches the main session, and side
// sessions never see each other's. Memories carry the session they were learned in; none (or
// 'main') is the main session, so everything from before sessions is visible everywhere.
import type { ReadonlyNeuralPersonaGraphStore } from '../character-graph/neural-persona/neuralPersonaGraphStore';
import type { CharacterConversationSummary, CharacterMemoryItem, CharacterMemoryState } from '../character-memory/characterMemoryTypes';
import type { MemoryLedger } from '../neural-memory/memoryLedger';
import type { PetConfig, PetPersonality } from '../types';
import { PRIMARY_DESKTOP_PET_SLOT_ID } from '../multiPetRoster';
import { MAIN_CHAT_SESSION_ID } from './chatSessions';

export function isMainSession(sessionId: string | null | undefined) {
  return !sessionId || sessionId === MAIN_CHAT_SESSION_ID;
}

/** A memory learned in `memorySession` can be used while talking in `currentSession`. */
export function isVisibleInSession(memorySession: string | null | undefined, currentSession: string) {
  return isMainSession(memorySession) || memorySession === currentSession;
}

function visibleItems(items: CharacterMemoryItem[], session: string) {
  return items.filter((item) => isVisibleInSession(item.sessionId, session));
}

/** What she remembers while in `session`: main + this session's items, the main summary followed by this session's. */
export function viewMemoryStateForSession(state: CharacterMemoryState, session: string): CharacterMemoryState {
  if (isMainSession(session)) {
    // Main never sees what side sessions learned; with nothing tagged the state is used as it is.
    return { ...state, items: visibleItems(state.items, session), viewedFor: MAIN_CHAT_SESSION_ID };
  }
  const own = state.sessionSummaries?.[session] ?? null;
  const main = state.summary;
  const summary: CharacterConversationSummary | null = own && main
    ? { ...own, text: `${main.text}\n\n（这条支线里）${own.text}` }
    : own ?? main;
  return { ...state, items: visibleItems(state.items, session), summary, viewedFor: session };
}

/**
 * Writes a change made on the session's view back: items new to the view are tagged with the
 * session, edits and removals of visible items apply as made, the summary goes to the session's
 * own slot, and hidden items (other sessions) are left alone.
 */
export function mergeMemoryStateFromSession(original: CharacterMemoryState, view: CharacterMemoryState, updatedView: CharacterMemoryState, session: string): CharacterMemoryState {
  let updated = updatedView;
  const { viewedFor: _viewed, ...rest } = updated;
  updated = rest;
  const visibleIds = new Set(view.items.map((item) => item.id));
  const hidden = original.items.filter((item) => !visibleIds.has(item.id));
  const updatedItems = updated.items.map((item) => (visibleIds.has(item.id) || isMainSession(session) ? item : { ...item, sessionId: item.sessionId ?? session }));
  if (isMainSession(session)) return { ...updated, items: [...hidden, ...updatedItems] };
  const summaryChanged = updated.summary !== view.summary;
  return {
    ...updated,
    items: [...hidden, ...updatedItems],
    summary: original.summary,
    sessionSummaries: summaryChanged && updated.summary
      ? { ...(original.sessionSummaries ?? {}), [session]: { ...updated.summary, text: updated.summary.text.replace(/^[\s\S]*（这条支线里）/u, '') } }
      : original.sessionSummaries,
  };
}

/** Her personality as seen from `session` (memory only), for building a reply's prompt. */
export function personalityForSession(personality: PetPersonality, session: string): PetPersonality {
  if (!personality.memoryState) return personality;
  return { ...personality, memoryState: viewMemoryStateForSession(personality.memoryState as CharacterMemoryState, session) };
}

/** Settings as seen from `session`: "关于你" items learned in other side sessions are left out. */
export function settingsForSession(settings: PetConfig['settings'], session: string): PetConfig['settings'] {
  if (!settings.sharedUserMemory?.some((item) => !isMainSession(item.sessionId))) return settings;
  return { ...settings, sharedUserMemory: visibleItems(settings.sharedUserMemory, session) };
}

/** Removes what a deleted side session learned (character items, its summary, its "关于你" items). */
export function forgetSessionMemories(config: PetConfig, petId: string, session: string): PetConfig {
  if (isMainSession(session)) return config;
  const strip = (state: CharacterMemoryState | undefined) => {
    if (!state) return state;
    const { [session]: _gone, ...summaries } = state.sessionSummaries ?? {};
    return { ...state, items: state.items.filter((item) => item.sessionId !== session), sessionSummaries: summaries };
  };
  const fix = <T extends { id: string; personality: PetPersonality }>(slot: T): T => (
    slot.id === petId ? { ...slot, personality: { ...slot.personality, memoryState: strip(slot.personality.memoryState as CharacterMemoryState | undefined) } } : slot
  );
  const primary = fix({ id: PRIMARY_DESKTOP_PET_SLOT_ID, personality: config.personality });
  return {
    ...config,
    companionPets: config.companionPets.map(fix),
    personality: primary.personality,
    neuralMemoryProposals: (config.neuralMemoryProposals ?? []).filter((proposal) => proposal.sessionId !== session),
    settings: { ...config.settings, sharedUserMemory: (config.settings.sharedUserMemory ?? []).filter((item) => item.sessionId !== session) },
  };
}

/** Her memory graph as seen from `session`: nodes learned in other side sessions (and their links) are hidden. */
export function graphStoreForSession(store: ReadonlyNeuralPersonaGraphStore, ledger: MemoryLedger, session: string): ReadonlyNeuralPersonaGraphStore {
  const hiddenIds = new Set(Object.entries(ledger).filter(([, history]) => !isVisibleInSession(history.session, session)).map(([nodeId]) => nodeId));
  if (!hiddenIds.size) return store;
  const nodeVisible = (nodeId: string) => !hiddenIds.has(nodeId);
  const edgeVisible = (edge: { sourceNodeId: string; targetNodeId: string }) => nodeVisible(edge.sourceNodeId) && nodeVisible(edge.targetNodeId);
  return {
    getEdge: (edgeId) => { const edge = store.getEdge(edgeId); return edge && edgeVisible(edge) ? edge : null; },
    getNode: (nodeId) => (nodeVisible(nodeId) ? store.getNode(nodeId) : null),
    listEdges: () => store.listEdges().filter(edgeVisible),
    listNodes: () => store.listNodes().filter((node) => nodeVisible(node.nodeId)),
    snapshot: () => {
      const snap = store.snapshot();
      return { ...snap, edges: snap.edges.filter(edgeVisible), nodes: snap.nodes.filter((node) => nodeVisible(node.nodeId)) };
    },
  };
}
