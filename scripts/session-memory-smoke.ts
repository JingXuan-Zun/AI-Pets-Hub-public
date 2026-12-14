// Memory per session: a side session sees main's memories + its own, what it learns never reaches
// main or other side sessions, its summary is its own, it cannot rewrite a main memory, and
// deleting it forgets what it learned.
import { strict as assert } from 'node:assert';
import { bindChatSessionConfig } from '../src/chat-sessions/chatSessionRuntime';
import { MAIN_CHAT_SESSION_ID } from '../src/chat-sessions/chatSessions';
import {
  forgetSessionMemories,
  graphStoreForSession,
  isVisibleInSession,
  mergeMemoryStateFromSession,
  personalityForSession,
  settingsForSession,
  viewMemoryStateForSession,
} from '../src/chat-sessions/sessionMemory';
import type { CharacterMemoryItem, CharacterMemoryState } from '../src/character-memory/characterMemoryTypes';
import { normalizeCharacterMemoryState } from '../src/character-memory/characterMemoryTypes';
import { appendNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalConfig';
import { normalizeNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalTypes';
import { DEFAULT_CONFIG } from '../src/constants';
import type { PetConfig } from '../src/types';

const item = (id: string, text: string, sessionId?: string): CharacterMemoryItem => ({ createdAt: 1, id, kind: 'other', source: 'auto', text, updatedAt: 1, ...(sessionId ? { sessionId } : {}) });
const A = 's-a';
const B = 's-b';
const state: CharacterMemoryState = {
  items: [item('m1', '主线：喜欢喝茶'), item('a1', '支线A：去了海边', A), item('b1', '支线B：搬了家', B)],
  itemsBackup: null,
  manualBackup: null,
  sessionSummaries: { [A]: { coveredUntil: 5, text: 'A里聊了海边', updatedAt: 5 } },
  summary: { coveredUntil: 3, text: '主线聊了茶', updatedAt: 3 },
};

// visibility
assert.ok(isVisibleInSession(undefined, A) && isVisibleInSession('main', A) && isVisibleInSession(A, A));
assert.ok(!isVisibleInSession(A, MAIN_CHAT_SESSION_ID) && !isVisibleInSession(A, B));

// views
const mainView = viewMemoryStateForSession(state, MAIN_CHAT_SESSION_ID);
assert.deepEqual(mainView.items.map((i) => i.id), ['m1'], 'main does not see what side sessions learned');
assert.equal(mainView.summary?.text, '主线聊了茶');
const plain = { ...state, items: [item('m1', 'x')] };
assert.deepEqual(viewMemoryStateForSession(plain, MAIN_CHAT_SESSION_ID).items, plain.items, 'nothing tagged: same memories');
// main writes back without dropping side-session items
const mainChanged = { ...mainView, items: [...mainView.items, item('m2', '主线新记的')] };
const mainMerged = mergeMemoryStateFromSession(state, mainView, mainChanged, MAIN_CHAT_SESSION_ID);
assert.deepEqual(mainMerged.items.map((i) => i.id).sort(), ['a1', 'b1', 'm1', 'm2'], 'side items survive a main write');
assert.equal(mainMerged.items.find((i) => i.id === 'm2')?.sessionId, undefined, 'main item untagged');
const aView = viewMemoryStateForSession(state, A);
assert.deepEqual(aView.items.map((i) => i.id), ['m1', 'a1'], 'A sees main + its own, not B');
assert.ok(aView.summary?.text.includes('主线聊了茶') && aView.summary.text.includes('A里聊了海边'), 'A summary = main past + its own');
assert.equal(viewMemoryStateForSession(state, B).summary?.text, '主线聊了茶', 'B without its own summary sees main past');

// write-back from A: new item tagged A, summary into A's slot, main and B untouched
const changed: CharacterMemoryState = { ...aView, items: [...aView.items, item('a2', '支线A：买了伞')], summary: { coveredUntil: 9, text: `${aView.summary!.text}，还买了伞`, updatedAt: 9 } };
const merged = mergeMemoryStateFromSession(state, aView, changed, A);
assert.equal(merged.items.find((i) => i.id === 'a2')?.sessionId, A, 'new item tagged with the session');
assert.ok(merged.items.some((i) => i.id === 'b1'), 'other session items kept');
assert.equal(merged.summary?.text, '主线聊了茶', 'main summary untouched');
assert.ok(merged.sessionSummaries?.[A]?.text.endsWith('还买了伞') && !merged.sessionSummaries[A].text.includes('主线聊了茶'), 'A summary stored without main text');
assert.deepEqual(viewMemoryStateForSession(merged, MAIN_CHAT_SESSION_ID).items.map((i) => i.id), ['m1'], 'main still sees only its own');

// survives saving (normalize keeps tags and session summaries)
const reloaded = normalizeCharacterMemoryState(JSON.parse(JSON.stringify(merged)));
assert.equal(reloaded.items.find((i) => i.id === 'a2')?.sessionId, A);
assert.equal(reloaded.sessionSummaries?.[A]?.text, merged.sessionSummaries?.[A]?.text);

// prompt personality + shared memory
const personality = { ...DEFAULT_CONFIG.personality, memoryState: state };
assert.deepEqual((personalityForSession(personality, A).memoryState as CharacterMemoryState).items.map((i) => i.id), ['m1', 'a1']);
const settings = { ...DEFAULT_CONFIG.settings, sharedUserMemory: [item('u1', '用户住在台北'), item('u2', '用户在A里说要去旅行', A)] };
assert.deepEqual(settingsForSession(settings, MAIN_CHAT_SESSION_ID).sharedUserMemory.map((i) => i.id), ['u1'], 'main does not see what A learned about the user');
assert.deepEqual(settingsForSession(settings, B).sharedUserMemory.map((i) => i.id), ['u1'], 'B does not see what A learned about the user');

// memory graph
const nodes = [{ nodeId: 'n-main' }, { nodeId: 'n-a' }, { nodeId: 'n-b' }] as never[];
const edges = [{ edgeId: 'e1', sourceNodeId: 'n-main', targetNodeId: 'n-a' }, { edgeId: 'e2', sourceNodeId: 'n-main', targetNodeId: 'n-b' }] as never[];
const store = { getEdge: (id: string) => (edges as Array<{ edgeId: string }>).find((e) => e.edgeId === id) ?? null, getNode: (id: string) => (nodes as Array<{ nodeId: string }>).find((n) => n.nodeId === id) ?? null, listEdges: () => edges, listNodes: () => nodes, snapshot: () => ({ edges, nodes }) } as never;
const ledger = { 'n-a': { events: [], mentions: 0, session: A }, 'n-b': { events: [], mentions: 0, session: B } };
const aStore = graphStoreForSession(store, ledger, A);
assert.deepEqual(aStore.listNodes().map((n) => n.nodeId), ['n-main', 'n-a'], 'A recalls main + its own nodes');
assert.equal(aStore.getNode('n-b'), null);
assert.deepEqual(aStore.listEdges().map((e) => e.edgeId), ['e1'], 'links to hidden nodes are hidden');
assert.deepEqual(graphStoreForSession(store, ledger, MAIN_CHAT_SESSION_ID).listNodes().map((n) => n.nodeId), ['n-main']);

// proposals: tagged with the open session; web learning stays main; tag survives saving
let config: PetConfig = { ...DEFAULT_CONFIG, chatSessions: { primary: { activeId: A, sessions: [{ createdAt: 1, id: A, title: '支线A' }] } } };
bindChatSessionConfig(() => config);
const proposal = (id: string, extra = {}) => ({ content: `内容${id}`, createdAt: 1, id, reason: '', roleId: 'primary', sourceExcerpt: '', sourceMessageIds: [], type: 'experience' as const, ...extra });
config = appendNeuralMemoryProposals(config, [proposal('p1'), proposal('p2', { sessionId: 'main' })]);
const saved = normalizeNeuralMemoryProposals(JSON.parse(JSON.stringify(config.neuralMemoryProposals)));
assert.equal(saved.find((p) => p.id === 'p1')?.sessionId, A, 'proposal from a side session keeps its session');
assert.equal(saved.find((p) => p.id === 'p2')?.sessionId, undefined, 'web learning proposal stays main');

// deleting A forgets what it learned
const withMemory: PetConfig = { ...config, personality: personality, settings };
const forgotten = forgetSessionMemories(withMemory, 'primary', A);
const left = forgotten.personality.memoryState as CharacterMemoryState;
assert.deepEqual(left.items.map((i) => i.id), ['m1', 'b1'], 'A items gone, main and B kept');
assert.equal(left.sessionSummaries?.[A], undefined, 'A summary gone');
assert.deepEqual(forgotten.settings.sharedUserMemory.map((i) => i.id), ['u1'], 'A "关于你" items gone');
assert.ok(!forgotten.neuralMemoryProposals?.some((p) => p.sessionId === A), 'A pending proposals gone');

console.log('session-memory-smoke passed');
