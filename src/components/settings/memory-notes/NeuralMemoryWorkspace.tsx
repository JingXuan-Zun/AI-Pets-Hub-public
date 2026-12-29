import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Settings2, X } from 'lucide-react';
import type {
  NeuralPersonaEdgeDraft,
  NeuralPersonaNode,
  NeuralPersonaNodeDraft,
  NeuralPersonaNodePatch,
  NeuralPersonaPersistedRecord,
} from '../../../character-graph/neural-persona';
import { insertNeuralMemoryLink } from '../../../neural-memory/neuralMemoryLinkInsertion';
import { isNeuralMemoryStagedNode } from '../../../neural-memory/neuralMemoryStaging';
import { requestNeuralMemoryTags } from '../../../neural-memory/neuralMemoryTagSuggestion';
import type { PetConfig } from '../../../types';
import { useStandaloneWindowDrag } from '../../../standaloneWindowDrag';
import { useStandaloneWindowFrame } from '../../../standaloneWindowFrame';
import { brainPlaceOf } from '../../../brain-galaxy/brainFromGraph';
import { BrainMemoryView, type BrainGoTo } from './BrainMemoryView';
import { coverLive2DPreviews } from '../../pet/live2dSharedRenderer';
import { NeuralMemoryNoteEditor, type MemoryCommandResult } from './NeuralMemoryNoteEditor';
import { NeuralMemoryNoteList } from './NeuralMemoryNoteList';
import { groupMemoryNotes, memoryNotes } from './neuralMemoryNotes';
import { memoryTopicOf, ungroupedMemories } from '../../../neural-memory/memoryTopics';
import { readTopicPages } from '../../../neural-memory/topicPages';
import { deleteMemories, tidyMemoryTopics } from '../../../neural-memory/memoryTopicStore';
import { memoryNotedAt, recordMemoryEvent, useMemoryLedger } from '../../../neural-memory/memoryLedger';
import { memoryCheckup } from '../../../neural-memory/memoryCheckup';
import { MemoryCheckupPanel } from './MemoryCheckupPanel';
import { clamp, LIST_WIDTH, PANE_MIN, paneStyleFor, useWorkspaceLayout, WorkspaceDivider } from './workspaceLayout';
import { growthBasis, growthBasisVerdict } from '../../../neural-memory/memoryDependencies';
import { memoryStatus } from '../../../neural-memory/memoryLifecycle';
import { PersonaNodeAvatar, PersonaNodeEditor } from './PersonaNodeEditor';
import { growthDiary, personaNodeId, withPersonaNode } from './personaNode';
import { memoryHasTag, type MemoryTagFilter } from './neuralMemoryTags';

/** How long a new memory stays on the 3D brain's memory strip (as on the trial page). */
const RECENT_STRIP_DAYS = 2;
const ICON_BUTTON = 'rounded p-1.5 text-muted-foreground hover:bg-black/5 hover:text-foreground';

function newMemoryDraft(): NeuralPersonaNodeDraft {
  return {
    baseWeight: 0.6, confidence: 0.8, decayRate: 0.02,
    influenceSummary: '新记忆',
    nodeId: `memory-manual-${Date.now().toString(36)}`,
    plasticity: 0.3, protected: false, scope: 'private', stability: 0.6,
    status: 'active', tags: [], type: 'experience',
  };
}

export interface NeuralMemoryWorkspaceProps {
  onClose: () => void;
  onCreateEdge: (edge: NeuralPersonaEdgeDraft) => Promise<MemoryCommandResult>;
  onCreateNode: (node: NeuralPersonaNodeDraft) => Promise<MemoryCommandResult>;
  onDeleteEdge: (edgeId: string, confirmProtectedRelationship: boolean) => Promise<MemoryCommandResult>;
  onDeleteNode: (nodeId: string, confirmProtectedNode: boolean) => Promise<MemoryCommandResult>;
  onOpen: () => void;
  onRefresh: () => Promise<unknown> | void;
  onUpdateNode: (nodeId: string, patch: NeuralPersonaNodePatch) => Promise<MemoryCommandResult>;
  /** Saves her persona prompt (the 人格节点's content). */
  onUpdatePersonaPrompt?: (personaPrompt: string) => void;
  /** “回顾一下”: she looks back now; returns what happened, in plain words. */
  onReflectGrowth?: () => Promise<string>;
  open: boolean;
  /** The chat-window avatar, shown on the 人格节点. */
  personaAvatarUrl?: string;
  personaPrompt?: string;
  record: NeuralPersonaPersistedRecord;
  roleName: string;
  /** Model settings for automatic tags. */
  settings: PetConfig['settings'];
  tools: ReactNode;
  wrapperRef: RefObject<HTMLDivElement | null>;
}

/** Compact title + open button, laid over the top-left of the graph preview. */
function WorkspaceSummary(props: { onOpen: () => void; record: NeuralPersonaPersistedRecord; roleName: string }) {
  const notes = memoryNotes(props.record.graph);
  const staged = notes.filter(isNeuralMemoryStagedNode).length;
  return (
    <div data-memory-workspace-summary className="flex items-center gap-2 rounded-md bg-background/80 py-1 pl-2 pr-1 text-2xs shadow-sm backdrop-blur-sm">
      <BookOpen className="h-4 w-4 shrink-0 text-primary" />
      <span className="font-semibold text-foreground">{props.roleName || '当前角色'}的记忆</span>
      <span className="text-muted-foreground" title="在工作台里编辑记忆、建立关联、查看关系图谱">
        {notes.length} 条{staged ? ` · ${staged} 条暂存` : ''}
      </span>
      <button type="button" onClick={props.onOpen} className="ml-1 shrink-0 rounded bg-primary px-2.5 py-1 font-semibold text-primary-foreground">
        打开工作台
      </button>
    </div>
  );
}

/** Full-window, Obsidian-style memory workspace: list, wide editor and a light graph. */
export function NeuralMemoryWorkspace(props: NeuralMemoryWorkspaceProps) {
  const { graph } = props.record;
  const notes = memoryNotes(graph);
  // Her 人格节点 is always there, even in a graph with no memories yet (personaNode.ts).
  const viewGraph = withPersonaNode(graph, props.record.roleId, props.roleName);
  const personaId = personaNodeId(props.record.roleId);
  const [selectedId, setSelectedId] = useState<string>();
  // Opened with nothing chosen, the first memory is shown in the editor, but the brain stays whole.
  const [chosen, setChosen] = useState(false);
  const choose = (nodeId: string | undefined) => { setChosen(Boolean(nodeId)); setSelectedId(nodeId); };
  // Where you are in the brain (its category), and where the list sends you.
  const [category, setCategory] = useState<string | null>(null);
  const [goTo, setGoTo] = useState<BrainGoTo | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [showCheckup, setShowCheckup] = useState(false);
  const { layout, update: updateLayout } = useWorkspaceLayout();
  // Closed, it stays closed while you click around; a double click on a memory opens it (12-29, user).
  const showEditor = (open: boolean) => { if (layout.editorClosed === open) updateLayout({ editorClosed: !open }); };
  const panesRef = useRef<HTMLDivElement>(null);
  const panesWidth = () => panesRef.current?.clientWidth ?? window.innerWidth;
  // The pane right after the list has the chosen width; the other takes the rest.
  const paneStyle = (order: number) => paneStyleFor(layout.editorClosed ? null : layout.firstWidth, order);
  const firstPaneWidth = () => (panesRef.current?.querySelector<HTMLElement>(layout.viewFirst ? '[data-workspace-view]' : '[data-workspace-editor]')?.offsetWidth ?? PANE_MIN);
  const [activating, setActivating] = useState(false);
  // The memory lifecycle (12-01): each memory's history, and plans whose day is over.
  const ledger = useMemoryLedger(props.record.roleId);
  const [tidying, setTidying] = useState('');
  const [tidyNote, setTidyNote] = useState('');
  const [tagFilter, setTagFilter] = useState<MemoryTagFilter | null>(null);
  // The workspace covers the settings title bar, so its own header moves the window instead.
  const inOwnWindow = new URLSearchParams(window.location.search).get('panel') === 'settings';
  const windowFrame = useStandaloneWindowFrame({ enabled: inOwnWindow });
  const windowDrag = useStandaloneWindowDrag({ enabled: inOwnWindow, isMaximized: windowFrame.isMaximized });
  const selected = notes.find((note) => note.nodeId === selectedId);
  const personaSelected = selectedId === personaId;
  const viewSelected = chosen ? (personaSelected ? personaId : selected?.nodeId) : undefined;

  // While the workspace covers the window, the Live2D preview under it stops drawing (12-02).
  useEffect(() => (props.open ? coverLive2DPreviews() : undefined), [props.open]);

  useEffect(() => {
    if (!selected && !personaSelected) { setChosen(false); setSelectedId(groupMemoryNotes(notes, '')[0]?.notes[0]?.nodeId ?? personaId); }
  }, [selected, personaSelected, notes.length]);
  // 11-25: the 3D brain replaces the 2D graph (her persona prompt is engraved on its core).
  const graphProps = { personaName: props.roleName, personaPrompt: props.personaPrompt, roleId: props.record.roleId };

  if (!props.open) {
    return (
      <div ref={props.wrapperRef}>
        {/* Graph preview on the settings page (her 人格节点 is always in it); clicking a node opens it in the workspace. */}
        <section data-memory-graph-preview className="relative h-[460px] overflow-hidden rounded-sm border border-border bg-background/60 text-foreground/70">
          <div className="absolute left-3 top-3 z-10">
            <WorkspaceSummary onOpen={props.onOpen} record={props.record} roleName={props.roleName} />
          </div>
          <BrainMemoryView
            {...graphProps}
            belowTopLeftBar
            graph={viewGraph}
            onSelect={(nodeId) => { choose(nodeId); props.onOpen(); }}
            selectedNodeId={viewSelected}
          />
        </section>
      </div>
    );
  }

  // Memories approved before 11-20 were staged: one click makes them all part of her chats.
  const staged = notes.filter(isNeuralMemoryStagedNode);
  // Topics (2026-11-26): the list groups by them; the button sorts the ungrouped ones once.
  const topicOf = (node: NeuralPersonaNode) => memoryTopicOf(graph, node);
  const placeOf = brainPlaceOf(graph);
  const topicPages = readTopicPages(props.record.roleId);
  const pageOf = (topic: string) => topicPages[topic]?.text ?? '';
  const statusOf = (node: NeuralPersonaNode) => memoryStatus({ createdAt: node.createdAt, history: ledger[node.nodeId], now: Date.now(), protected: node.protected, text: node.influenceSummary });
  const fadedDays = (node: NeuralPersonaNode) => statusOf(node).fadedDays ?? 0;
  const pastPlanDay = (node: NeuralPersonaNode) => statusOf(node).pastPlanDay ?? '';
  const oldUpdateSince = (node: NeuralPersonaNode) => statusOf(node).oldUpdateSince ?? '';
  const aliveIds = new Set(graph.nodes.filter((item) => item.status !== 'deleted').map((item) => item.nodeId));
  const basisOf = (node: NeuralPersonaNode) => {
    const basis = growthBasis({ alive: (id) => aliveIds.has(id), edges: graph.edges, growth: node, ledger, statusOf: (id) => { const memory = graph.nodes.find((item) => item.nodeId === id); return memory ? statusOf(memory) : null; } });
    return { changedFrom: basis.changed.map((item) => item.from), verdict: growthBasisVerdict(basis) };
  };
  // 记忆体检 (12-01, lifecycle step 6): everything the rules flagged, waiting on the user.
  const growthIds = new Set(growthDiary(graph).map((entry) => entry.nodeId));
  const checkupItems = memoryCheckup([
    ...notes.filter((note) => !growthIds.has(note.nodeId)).map((note) => ({ nodeId: note.nodeId, status: statusOf(note), text: note.influenceSummary })),
    ...graph.nodes.filter((node) => growthIds.has(node.nodeId)).map((node) => ({ growth: basisOf(node), nodeId: node.nodeId, status: null, text: node.influenceSummary })),
  ]);
  // 记忆条 (12-02): memories noted in the last two days, newest first.
  const recentMemories = notes
    .map((note) => ({ nodeId: note.nodeId, notedAt: memoryNotedAt(ledger[note.nodeId], note.createdAt), permanent: Boolean(note.protected), text: note.influenceSummary }))
    .filter((item) => Date.now() - item.notedAt < RECENT_STRIP_DAYS * 86_400_000)
    .sort((a, b) => b.notedAt - a.notedAt);
  const deleteMany = async (nodeIds: string[]) => {
    const result = await deleteMemories(props.record.roleId, nodeIds);
    setTidyNote(result.ok ? `删掉了 ${result.deleted} 条` : `删除没完成（${result.reason}）`);
    if (selectedId && nodeIds.includes(selectedId)) choose(undefined);
    await props.onRefresh();
  };
  const ungroupedCount = ungroupedMemories(graph).length;
  const tidyTopics = async () => {
    setTidyNote('');
    setTidying('整理中…');
    try {
      const result = await tidyMemoryTopics({
        onProgress: (done, total) => setTidying(`整理中 ${done}/${total}…`),
        roleId: props.record.roleId,
        roleName: props.roleName,
        settings: props.settings,
      });
      setTidyNote(result.ok ? `分好了 ${result.placed} 条` : `整理没完成（${result.reason}），已分好的 ${result.placed} 条保留`);
    } catch (error) {
      setTidyNote(`整理失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setTidying('');
      await props.onRefresh();
    }
  };
  const activateStaged = async () => {
    setActivating(true);
    try {
      for (const note of staged) await props.onUpdateNode(note.nodeId, { status: 'active' });
    } finally {
      setActivating(false);
    }
  };
  const createMemory = async () => {
    const draft = newMemoryDraft();
    if ((await props.onCreateNode(draft)).status === 'ok') { choose(draft.nodeId); showEditor(true); }
  };
  const autoTag = async (nodeId: string) => {
    const node = notes.find((note) => note.nodeId === nodeId);
    if (!node) return '';
    const added = await requestNeuralMemoryTags(node, notes, props.roleName, props.settings);
    if (!added.length) return '没有新的标签';
    const result = await props.onUpdateNode(nodeId, { tags: [...node.tags, ...added] });
    return result.status === 'ok' ? `已添加 ${added.map((tag) => tag.label).join('、')}` : `保存失败：${result.reason ?? result.status}`;
  };
  const dropLink = async (sourceNodeId: string, targetNodeId: string, offset: number) => {
    const result = await insertNeuralMemoryLink({
      offset, roleId: props.record.roleId, sourceNodeId, targetNodeId,
    });
    await props.onRefresh();
    return result;
  };

  // Portal to <body>: the settings shell's backdrop-filter would otherwise trap
  // `fixed` inside the middle column instead of covering the whole window.
  return createPortal(
    <div ref={props.wrapperRef} data-memory-workspace className="fixed inset-0 z-modal flex flex-col overflow-hidden bg-background text-foreground">
      <header
        className="flex h-10 shrink-0 select-none items-center gap-2 border-b border-border/70 px-3 text-xs"
        onPointerDown={windowDrag.startWindowDrag}
        onDoubleClick={(event) => {
          if (inOwnWindow && !(event.target as HTMLElement).closest('button')) windowFrame.toggleMaximizeWindow();
        }}
      >
        <BookOpen className="h-4 w-4 text-muted-foreground" />
        <span className="font-medium">记忆</span>
        <span className="text-muted-foreground">· {props.roleName || '当前角色'} · {notes.length} 条</span>
        <div className="ml-auto flex items-center gap-1">
          {ungroupedCount ? (
            <button type="button" disabled={Boolean(tidying)} onClick={() => void tidyTopics()} title="让她把还没分组的记忆按主题整理好（调用一次模型）" className="mr-1 rounded border border-border px-2 py-1 text-2xs hover:bg-black/5 disabled:opacity-50">
              {tidying || `整理分组（${ungroupedCount} 条未分组）`}
            </button>
          ) : null}
          {tidyNote ? <span className="mr-1 text-2xs text-muted-foreground">{tidyNote}</span> : null}
          {checkupItems.length || showCheckup ? (
            <button type="button" data-memory-checkup-button onClick={() => { if (!showCheckup || layout.editorClosed) { setShowCheckup(true); showEditor(true); } else setShowCheckup(false); }} title="可能已经不对的记忆：过了日子的安排、可能变了的近况、淡了的记忆、依据变了的成长" className={`mr-1 rounded border px-2 py-1 text-2xs ${showCheckup ? 'border-primary bg-primary/10 text-primary' : 'border-amber-300 text-amber-800 hover:bg-amber-50'}`}>
              {showCheckup ? '关闭体检' : `体检（${checkupItems.length}）`}
            </button>
          ) : null}
          {staged.length ? (
            <button type="button" disabled={activating} onClick={() => void activateStaged()} title="以前认可的记忆是暂存的，点一下全部参与聊天" className="mr-1 rounded bg-primary px-2 py-1 text-2xs font-semibold text-primary-foreground disabled:opacity-50">
              {activating ? '生效中…' : `全部生效（${staged.length} 条）`}
            </button>
          ) : null}
          <button type="button" title="工具" aria-label="工具" onClick={() => setShowTools(!showTools)} className={`${ICON_BUTTON} ${showTools ? 'text-primary' : ''}`}><Settings2 className="h-4 w-4" /></button>
          <button type="button" title="退出（Esc）" aria-label="退出" onClick={props.onClose} className={ICON_BUTTON}><X className="h-4 w-4" /></button>
        </div>
      </header>
      {/* Layout (12-01): dividers drag, ⇄ swaps the editor and the 3D view; CSS order, so the view is never rebuilt. */}
      <div ref={panesRef} data-workspace-panes className="relative flex min-h-0 flex-1">
        <div className="flex h-full min-h-0 shrink-0 flex-col bg-secondary/40" style={{ order: 0, width: layout.listWidth }}>
          <button
            type="button"
            data-persona-node-row
            onClick={() => choose(personaId)}
            onDoubleClick={() => showEditor(true)}
            className={`flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-2 text-left text-xs ${personaSelected ? 'bg-primary/10 text-primary' : 'hover:bg-black/5'}`}
          >
            <PersonaNodeAvatar avatarUrl={props.personaAvatarUrl} name={props.roleName} size={24} />
            <span className="min-w-0 flex-1 truncate font-semibold">人格</span>
            <span className="text-2xs text-muted-foreground">{props.personaPrompt?.trim() ? `${props.personaPrompt.length} 字` : '未填写'}</span>
          </button>
          <div className="min-h-0 flex-1">
          <NeuralMemoryNoteList
            notes={notes}
            onClearTagFilter={() => setTagFilter(null)}
            onCreate={() => void createMemory()}
            onDelete={(nodeId) => {
              void props.onDeleteNode(nodeId, false).then((result) => {
                if (result.status === 'ok' && nodeId === selectedId) choose(undefined);
              });
            }}
            activeCategory={category}
            categoryOf={(node) => placeOf(node).category}
            onPickCategory={(name) => setGoTo({ at: Date.now(), category: name })}
            onSelect={(nodeId) => { setShowCheckup(false); choose(nodeId); setGoTo({ at: Date.now(), memory: nodeId }); }}
            onOpenEditor={() => showEditor(true)}
            selectedNodeId={selected?.nodeId}
            onDeleteMany={deleteMany}
            tagFilter={tagFilter}
            fadedOf={fadedDays}
            oldOf={oldUpdateSince}
            pastOf={pastPlanDay}
            topicOf={topicOf}
            pageOf={pageOf}
          />
          </div>
        </div>
        <div style={{ order: 1 }} className="flex">
          <WorkspaceDivider
            label="记忆列表的宽度"
            onReset={() => updateLayout({ listWidth: LIST_WIDTH.default })}
            onResize={(width) => updateLayout({ listWidth: clamp(width, LIST_WIDTH.min, Math.min(LIST_WIDTH.max, panesWidth() - 2 * PANE_MIN)) })}
            startWidth={() => layout.listWidth}
          />
        </div>
        {/* Closed it is only hidden: nothing being written is lost. */}
        <div data-workspace-editor className={`relative min-h-0 min-w-0 ${layout.editorClosed ? 'hidden' : ''}`} style={paneStyle(layout.viewFirst ? 4 : 2)}>
        <button type="button" data-workspace-editor-close title="关闭编辑区（双击任意一条记忆会再打开）" aria-label="关闭编辑区" onClick={() => showEditor(false)} className={`${ICON_BUTTON} absolute right-2 top-2 z-10`}><X className="h-3.5 w-3.5" /></button>
        <main className="custom-scrollbar h-full overflow-y-auto">
          {showCheckup ? (
            <MemoryCheckupPanel
              items={checkupItems}
              onDelete={deleteMany}
              onMakePermanent={(nodeId) => props.onUpdateNode(nodeId, { protected: true })}
              onOpen={(nodeId) => { setShowCheckup(false); choose(growthIds.has(nodeId) && !notes.some((note) => note.nodeId === nodeId) ? personaId : nodeId); }}
              onStillRight={(nodeId) => recordMemoryEvent(props.record.roleId, nodeId, { at: Date.now(), kind: 'checked' })}
            />
          ) : personaSelected ? (
            <PersonaNodeEditor
              avatarUrl={props.personaAvatarUrl}
              growth={growthDiary(graph, basisOf)}
              name={props.roleName}
              onOpenNode={choose}
              onReflect={props.onReflectGrowth}
              onSave={(text) => props.onUpdatePersonaPrompt?.(text)}
              personaPrompt={props.personaPrompt ?? ''}
            />
          ) : selected ? (
            <NeuralMemoryNoteEditor
              activeTagFilterId={tagFilter?.id}
              graph={graph}
              history={ledger[selected.nodeId]}
              node={selected}
              fadedDays={fadedDays(selected)}
              oldUpdateSince={oldUpdateSince(selected)}
              pastPlanDay={pastPlanDay(selected)}
              onCreateEdge={props.onCreateEdge}
              onDelete={async () => {
                const result = await props.onDeleteNode(selected.nodeId, false);
                if (result.status === 'ok') choose(undefined);
                return result;
              }}
              onDeleteEdge={(edgeId) => props.onDeleteEdge(edgeId, false)}
              onAutoTag={() => autoTag(selected.nodeId)}
              onDropLink={(targetNodeId, offset) => dropLink(selected.nodeId, targetNodeId, offset)}
              onFilterTag={(filter) => setTagFilter(tagFilter?.id === filter.id ? null : filter)}
              onSelect={choose}
              onUpdate={(patch) => props.onUpdateNode(selected.nodeId, patch)}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">选择左边的一条记忆，或者新建一条</div>
          )}
        </main>
        </div>
        <div style={{ order: 3 }} className={layout.editorClosed ? 'hidden' : 'flex'}>
          <WorkspaceDivider
            label={layout.viewFirst ? '视图和编辑区的分界' : '编辑区和视图的分界'}
            onReset={() => updateLayout({ firstWidth: null })}
            onResize={(width) => updateLayout({ firstWidth: clamp(width, PANE_MIN, panesWidth() - layout.listWidth - PANE_MIN) })}
            onSwap={() => updateLayout({ firstWidth: null, viewFirst: !layout.viewFirst })}
            startWidth={() => firstPaneWidth()}
            swapTitle={layout.viewFirst ? '把视图换回右边' : '把视图换到中间'}
          />
        </div>
        <section data-workspace-view className="relative min-h-0 min-w-0 bg-secondary/40 text-foreground/70" style={paneStyle(layout.viewFirst ? 2 : 4)}>
          <BrainMemoryView
            {...graphProps}
            goTo={goTo}
            graph={viewGraph}
            editorClosed={layout.editorClosed}
            onCategoryChange={setCategory}
            onOpenEditor={() => showEditor(true)}
            highlightNodeIds={tagFilter ? new Set(notes.filter((note) => memoryHasTag(note, tagFilter.id)).map((note) => note.nodeId)) : undefined}
            onSelect={choose}
            selectedNodeId={viewSelected}
            strips={{
              // Permanent memories never go to the deletion strip (as on the trial page).
              checkup: checkupItems.filter((item) => !notes.find((note) => note.nodeId === item.nodeId)?.protected),
              onDelete: deleteMany,
              onMakePermanent: (nodeId) => props.onUpdateNode(nodeId, { protected: true }),
              onOpen: (nodeId) => { setShowCheckup(false); showEditor(true); choose(growthIds.has(nodeId) && !notes.some((note) => note.nodeId === nodeId) ? personaId : nodeId); },
              onStillRight: (nodeId) => recordMemoryEvent(props.record.roleId, nodeId, { at: Date.now(), kind: 'checked' }),
              recent: recentMemories,
            }}
          />
        </section>
        {showTools ? (
          <aside data-memory-tools className="absolute inset-y-0 right-0 z-20 w-[min(520px,90vw)] space-y-3 overflow-y-auto custom-scrollbar border-l border-border bg-background p-3 shadow-xl">
            {props.tools}
          </aside>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
