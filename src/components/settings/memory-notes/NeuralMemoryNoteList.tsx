import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ChevronDown, ChevronRight, PenSquare, Search, X } from 'lucide-react';
import type { NeuralPersonaNode } from '../../../character-graph/neural-persona';
import { isNeuralMemoryStagedNode } from '../../../neural-memory/neuralMemoryStaging';
import { countCategories, MemoryCategoryChips, TopicCategories } from './memoryCategories';
import { groupMemoryNotes, memoryNoteTitle } from './neuralMemoryNotes';
import { memoryHasTag, type MemoryTagFilter } from './neuralMemoryTags';

/** Drag payload type: dropping a memory into another memory's text links them. */
export const MEMORY_DRAG_TYPE = 'application/x-neural-memory-node';

const ICON_BUTTON = 'rounded p-1.5 text-muted-foreground hover:bg-black/5 hover:text-foreground';

export function NeuralMemoryNoteList(props: {
  /** The brain's category of a memory, the one you are in there, and going to one. */
  activeCategory?: string | null;
  categoryOf?: (node: NeuralPersonaNode) => string;
  onPickCategory?: (name: string | null) => void;
  notes: NeuralPersonaNode[];
  onClearTagFilter: () => void;
  onCreate: () => void;
  onDelete: (nodeId: string) => void;
  /** Deletes several at once (multi-select); resolves when done. */
  onDeleteMany?: (nodeIds: string[]) => Promise<void>;
  onSelect: (nodeId: string) => void;
  /** A double click on a memory: its text beside the brain, also when that was closed. */
  onOpenEditor?: () => void;
  selectedNodeId?: string;
  tagFilter: MemoryTagFilter | null;
  /** Her memory's topic ('' = none): the list is shown under topic headers. */
  topicOf?: (node: NeuralPersonaNode) => string;
  /** Her page for a topic ('' = none yet), shown under its header (neural-memory/topicPages.ts). */
  pageOf?: (topic: string) => string;
  /** A plan whose day is over: its date ('' = not a past plan). */
  pastOf?: (node: NeuralPersonaNode) => string;
  /** An old "lately" update not brought up since: when ('' = not one). */
  oldOf?: (node: NeuralPersonaNode) => string;
  /** Days since it last came up (0 = not fading). */
  fadedOf?: (node: NeuralPersonaNode) => number;
}) {
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // Right-click menu: the first click arms deletion, the second confirms it.
  // The Delete key opens it already armed, so Enter confirms and Esc cancels.
  const [menu, setMenu] = useState<{ armed: boolean; nodeId: string; x: number; y: number } | null>(null);
  const tagged = props.tagFilter ? props.notes.filter((note) => memoryHasTag(note, props.tagFilter!.id)) : props.notes;
  const groups = groupMemoryNotes(tagged, query, props.topicOf);
  const ordered = groups.flatMap((group) => group.notes);
  // Collapsed topics (headers stay; a search opens every group).
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const showHeaders = Boolean(props.topicOf) && groups.length > 1;
  const active = props.categoryOf ? props.activeCategory ?? null : null;
  const inActive = (note: NeuralPersonaNode) => active !== null && props.categoryOf?.(note) === active;
  // Opened in the brain: its topic unfolds and the row comes into view.
  const listRef = useRef<HTMLElement>(null);
  const shownRef = useRef(props.selectedNodeId);
  useEffect(() => {
    if (!props.selectedNodeId || shownRef.current === props.selectedNodeId) return undefined;
    shownRef.current = props.selectedNodeId;
    const key = groups.find((group) => group.notes.some((note) => note.nodeId === props.selectedNodeId))?.key;
    if (key) setCollapsed((current) => (current.has(key) ? new Set([...current].filter((item) => item !== key)) : current));
    const frame = requestAnimationFrame(() => listRef.current?.querySelector('[data-memory-row-selected]')?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [props.selectedNodeId]);
  // Multi-select (2026-11-26): Ctrl+click toggles, Shift+click selects a range, 选中本组 a whole topic.
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [bulkArmed, setBulkArmed] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const visibleIds = new Set(ordered.map((note) => note.nodeId));
  const pickedIds = [...picked].filter((id) => visibleIds.has(id));
  const pickedProtected = ordered.filter((note) => picked.has(note.nodeId) && note.protected).length;
  const setPick = (next: Set<string>) => { setPicked(next); setBulkArmed(false); };
  const clickNote = (event: MouseEvent, nodeId: string) => {
    if (props.onDeleteMany && (event.ctrlKey || event.metaKey)) {
      const next = new Set(picked);
      if (!next.size && props.selectedNodeId && visibleIds.has(props.selectedNodeId)) next.add(props.selectedNodeId);
      if (next.has(nodeId)) next.delete(nodeId); else next.add(nodeId);
      setPick(next);
      setAnchorId(nodeId);
      return;
    }
    if (props.onDeleteMany && event.shiftKey) {
      const from = ordered.findIndex((note) => note.nodeId === (anchorId ?? props.selectedNodeId));
      const to = ordered.findIndex((note) => note.nodeId === nodeId);
      if (from >= 0 && to >= 0) {
        const [start, end] = from < to ? [from, to] : [to, from];
        setPick(new Set([...picked, ...ordered.slice(start, end + 1).map((note) => note.nodeId)]));
        return;
      }
    }
    if (picked.size) setPick(new Set());
    setAnchorId(nodeId);
    props.onSelect(nodeId);
  };
  const deletePicked = async () => {
    if (!props.onDeleteMany || !pickedIds.length) return;
    if (!bulkArmed) { setBulkArmed(true); return; }
    setBulkBusy(true);
    try {
      await props.onDeleteMany(pickedIds);
      setPick(new Set());
    } finally {
      setBulkBusy(false);
    }
  };
  return (
    <aside data-memory-note-list className="relative flex h-full min-h-0 flex-col" onClick={() => setMenu(null)}>
      <div className="flex items-center gap-1 px-3 py-2">
        <button type="button" title="新建记忆" aria-label="新建记忆" onClick={props.onCreate} className={ICON_BUTTON}><PenSquare className="h-4 w-4" /></button>
        <button type="button" title="搜索" aria-label="搜索" onClick={() => { setSearching(!searching); setQuery(''); }} className={`${ICON_BUTTON} ${searching ? 'text-primary' : ''}`}><Search className="h-4 w-4" /></button>
      </div>
      {searching ? (
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索记忆" className="mx-3 mb-2 h-7 rounded border border-border bg-background px-2 text-xs outline-none focus:border-primary" />
      ) : null}
      {pickedIds.length ? (
        <div data-memory-multi-select className="mx-3 mb-2 flex items-center gap-1 rounded bg-primary/10 px-2 py-1 text-xs text-primary">
          <span className="min-w-0 flex-1 truncate">已选 {pickedIds.length} 条{pickedProtected ? `（含 ${pickedProtected} 条永久记忆）` : ''}</span>
          <button type="button" disabled={bulkBusy} onClick={() => void deletePicked()} className={`rounded px-1.5 py-0.5 ${bulkArmed ? 'bg-destructive text-white' : 'text-destructive hover:bg-destructive/10'} disabled:opacity-50`}>
            {bulkBusy ? '删除中…' : bulkArmed ? `确认删除 ${pickedIds.length} 条` : '删除'}
          </button>
          <button type="button" aria-label="取消选择" title="取消选择（Esc）" onClick={() => setPick(new Set())} className="rounded p-0.5 hover:bg-primary/15"><X className="h-3 w-3" /></button>
        </div>
      ) : null}
      {props.tagFilter ? (
        <div data-memory-tag-filter className="mx-3 mb-2 flex items-center gap-1 rounded bg-primary/10 px-2 py-1 text-xs text-primary">
          <span className="min-w-0 flex-1 truncate">#{props.tagFilter.label} · {tagged.length} 条</span>
          <button type="button" aria-label="清除标签筛选" title="清除标签筛选" onClick={props.onClearTagFilter} className="rounded p-0.5 hover:bg-primary/15"><X className="h-3 w-3" /></button>
        </div>
      ) : null}
      {props.categoryOf && props.onPickCategory && !query ? <MemoryCategoryChips active={active} categories={countCategories(props.notes, props.categoryOf)} onPick={props.onPickCategory} /> : null}
      <nav ref={listRef} className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.map((group) => {
          const closed = showHeaders && !query && collapsed.has(group.key);
          const here = active === null ? 0 : group.notes.filter(inActive).length;
          return (
          <div key={group.key} data-memory-topic={group.key}>
            {showHeaders ? (
              <button
                type="button"
                onClick={() => setCollapsed((current) => { const next = new Set(current); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next; })}
                data-topic-here={active === null ? undefined : here}
                className={`mt-1 flex w-full items-center gap-1 px-1.5 py-1 text-left text-2xs font-semibold text-muted-foreground hover:text-foreground ${active !== null && !here ? 'opacity-45' : ''}`}
              >
                {closed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                <span className={props.categoryOf ? 'max-w-[60%] shrink-0 truncate' : 'min-w-0 flex-1 truncate'}>{group.label}</span>
                {props.categoryOf ? <TopicCategories active={active} categories={countCategories(group.notes, props.categoryOf)} /> : null}
                {props.onDeleteMany ? (
                  <span
                    role="button"
                    tabIndex={0}
                    title="选中这一组的全部记忆"
                    onClick={(event) => {
                      event.stopPropagation();
                      const ids = group.notes.map((note) => note.nodeId);
                      const all = ids.every((id) => picked.has(id));
                      const next = new Set(picked);
                      ids.forEach((id) => (all ? next.delete(id) : next.add(id)));
                      setPick(next);
                    }}
                    className="rounded px-1 font-normal text-primary/80 hover:bg-primary/10"
                  >
                    {group.notes.every((note) => picked.has(note.nodeId)) ? '取消本组' : '选中本组'}
                  </span>
                ) : null}
                <span className={here ? 'font-semibold text-amber-600' : 'font-normal'} title={here ? `「${active}」里有 ${here} 条，这个主题一共 ${group.notes.length} 条` : undefined}>{here ? `${here}/` : ''}{group.notes.length}</span>
              </button>
            ) : null}
            {showHeaders && !closed && !query && props.pageOf?.(group.label) ? (
              <p data-topic-page title="她自己整理的这一主题的总结（每天做梦时更新），以下面的单条记忆为准" className="mx-1.5 mb-1 whitespace-pre-line rounded bg-muted/40 px-2 py-1 text-2xs leading-relaxed text-muted-foreground">
                {props.pageOf(group.label)}
              </p>
            ) : null}
            {closed ? null : group.notes.map((note) => {
          const selected = picked.size ? picked.has(note.nodeId) : note.nodeId === props.selectedNodeId;
          const marked = inActive(note);
          return (
            <button
              key={note.nodeId}
              type="button"
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData(MEMORY_DRAG_TYPE, note.nodeId);
                event.dataTransfer.effectAllowed = 'link';
              }}
              onClick={(event) => clickNote(event, note.nodeId)}
              onDoubleClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) props.onOpenEditor?.(); }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && picked.size) { setPick(new Set()); return; }
                if (event.key !== 'Delete') return;
                if (pickedIds.length > 1) { event.preventDefault(); void deletePicked(); return; }
                event.preventDefault();
                props.onSelect(note.nodeId);
                const box = event.currentTarget.closest('aside')!.getBoundingClientRect();
                const row = event.currentTarget.getBoundingClientRect();
                setMenu({ armed: true, nodeId: note.nodeId, x: row.left - box.left + 24, y: row.bottom - box.top });
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                const box = event.currentTarget.closest('aside')!.getBoundingClientRect();
                setMenu({ armed: false, nodeId: note.nodeId, x: event.clientX - box.left, y: event.clientY - box.top });
              }}
              title={note.influenceSummary}
              data-memory-row-selected={note.nodeId === props.selectedNodeId || undefined}
              data-memory-in-category={marked || undefined}
              className={`flex w-full items-center gap-1.5 rounded border-l-2 px-3 py-1 text-left text-[13px] leading-6 ${marked ? 'border-amber-400' : `border-transparent ${active !== null && !selected ? 'opacity-45' : ''}`} ${selected ? (picked.size ? 'bg-primary/15 text-foreground' : 'bg-black/[0.06] text-foreground') : 'text-foreground/80 hover:bg-black/[0.04]'}`}
            >
              {isNeuralMemoryStagedNode(note) ? <span title="暂存，尚未生效" className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" /> : null}
              {props.pastOf?.(note) ? <span data-memory-past title={`这件事的日子（${props.pastOf(note)}）已经过了：她还记得，但不会当成还没发生`} className="shrink-0 rounded bg-black/5 px-1 text-[10px] text-muted-foreground">已过</span> : null}
              {props.oldOf?.(note) ? <span data-memory-old title={`这是${props.oldOf(note)}记的近况，之后没再提过：她会当成“可能已经变了”，合适时顺口问问`} className="shrink-0 rounded bg-black/5 px-1 text-[10px] text-muted-foreground">可能变了</span> : null}
              {props.fadedOf?.(note) ? <span data-memory-faded title={`${props.fadedOf(note)} 天没想起、没提过：她想起它的分量会慢慢变小（不会自己删掉，留不留你决定；设成永久就不会淡）`} className="shrink-0 rounded bg-black/5 px-1 text-[10px] text-muted-foreground/70">淡了</span> : null}
              <span className="min-w-0 flex-1 truncate">{memoryNoteTitle(note, 30)}</span>
              {props.categoryOf ? <span data-memory-category className={`shrink-0 text-[10px] ${marked ? 'text-amber-600' : 'text-muted-foreground/60'}`}>{props.categoryOf(note)}</span> : null}
            </button>
          );
        })}
          </div>
          );
        })}
        {!ordered.length ? (
          <p className="px-3 py-2 text-xs leading-5 text-muted-foreground">{query || props.tagFilter ? '没有匹配的记忆' : '还没有记忆'}</p>
        ) : null}
      </nav>
      {menu ? (
        <div style={{ left: menu.x, top: menu.y }} className="absolute z-20 min-w-36 rounded-md border border-border bg-background p-1 text-xs shadow-lg" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            autoFocus={menu.armed}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setMenu(null); } }}
            onClick={() => {
              if (!menu.armed) { setMenu({ ...menu, armed: true }); return; }
              props.onDelete(menu.nodeId);
              setMenu(null);
            }}
            className="w-full rounded px-2 py-1 text-left text-destructive hover:bg-destructive/10"
          >
            {menu.armed ? '确认删除（Enter）' : '删除这条记忆'}
          </button>
        </div>
      ) : null}
    </aside>
  );
}
