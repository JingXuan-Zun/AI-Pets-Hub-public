import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Orbit, Search, Settings2, X } from 'lucide-react';
import type { NeuralPersonaGraphSnapshot } from '../../../character-graph/neural-persona';
import { brainFromGraph, brainMemoryNodes } from '../../../brain-galaxy/brainFromGraph';
import { BrainScene, type BrainLevel, type BrainTheme } from '../../../brain-galaxy/brainScene';
import '../../../brain-galaxy/brainScene.css';
import { personaNodeId } from './personaNode';
import { LIVING_BRAIN, learnedWeight, warmMemories } from '../../../neural-memory/neuralActivity';
import { clearNeuralActivity, useNeuralActivity } from '../../../neural-memory/neuralActivityStore';
import type { CheckupItem } from '../../../neural-memory/memoryCheckup';
import { pickedTwice, type BrainPick } from './doublePick';
import { BrainStripPanel, type BrainStripActions, type BrainStripRecent } from './BrainStripPanel';

/**
 * Her knowledge memory as the 3D brain (2026-11-25, replacing the 2D graph): categories as
 * galaxies, topics as balls, memories as neurons, her persona prompt engraved on the gold core.
 * Same props as the old graph view: clicking a neuron opens that memory in the editor beside it,
 * clicking the core opens her persona; picking a memory in the list flies to it.
 *
 * 2026-11-27 (user): the trial page's controls came along — 回上一层, 核心视角, search, where you
 * are with the neuron count, and a gear menu with the look (size per level, brightness, glow,
 * threshold), colour, the growth replay and a preview of the coming days. Look and colour are
 * saved per character.
 *
 * 2026-12-02 (user): the two strips carry real memories — the memory strip her newest ones, the
 * deletion strip what the 体检 flagged. Click a strip (or its chip) to see and decide on them.
 */

type Look = ReturnType<BrainScene['getLook']>;
interface SavedLook { look?: Partial<Look>; theme?: BrainTheme }

const LEVEL_NAMES: Record<BrainLevel['kind'], string> = { brain: '全脑', cluster: '话题', core: '核心', galaxy: '大类', sub: '小组' };
const LEVEL_HERE: Record<BrainLevel['kind'], string> = { brain: '全脑', cluster: '这个话题', core: '核心', galaxy: '这个大类', sub: '这件事' };
const THEMES: Array<[BrainTheme, string]> = [['amber', '琥珀'], ['pink', '粉'], ['cyan', '青']];
const SLIDERS: Array<{ key: 'neuronSize' | 'brightness' | 'glow' | 'threshold'; label: string; min: number; max: number; step: number }> = [
  { key: 'neuronSize', label: '点大小', max: 10, min: 1, step: 0.5 },
  { key: 'brightness', label: '亮度', max: 1.5, min: 0.3, step: 0.05 },
  { key: 'glow', label: '光晕', max: 1.5, min: 0, step: 0.05 },
  { key: 'threshold', label: '门槛', max: 0.8, min: 0, step: 0.02 },
];

const lookKey = (roleId: string) => `desktop-pet.brain-look.v1:${roleId}`;
function readSaved(roleId: string): SavedLook {
  try { return JSON.parse(localStorage.getItem(lookKey(roleId)) ?? '{}') as SavedLook; } catch { return {}; }
}
function writeSaved(roleId: string, saved: SavedLook | null) {
  try {
    if (saved) localStorage.setItem(lookKey(roleId), JSON.stringify(saved));
    else localStorage.removeItem(lookKey(roleId));
  } catch { /* not remembered */ }
}

/** Sent from beside the brain: to a memory (also the one already open), into a category, or (null) back out. */
export type BrainGoTo = { at: number } & ({ category: string | null; memory?: undefined } | { category?: undefined; memory: string });

const BUTTON = 'flex h-7 items-center gap-1 rounded-md bg-black/60 px-2 text-2xs text-amber-100 hover:bg-black/80 hover:text-white';

export function BrainMemoryView(props: {
  /** Something else sits at the top-left (the settings preview's 记忆 bar): put 当前位置 under it. */
  belowTopLeftBar?: boolean;
  /** The editor beside it is closed: say how it comes back. */
  editorClosed?: boolean;
  goTo?: BrainGoTo | null;
  graph: NeuralPersonaGraphSnapshot;
  /** The category you are in changed (null = the whole brain or the core). */
  onCategoryChange?: (name: string | null) => void;
  highlightNodeIds?: Set<string>;
  /** The same memory (or the core) clicked twice in a row. */
  onOpenEditor?: () => void;
  onSelect: (nodeId: string) => void;
  personaName?: string;
  /** Engraved on the core; drawn by the program only. */
  personaPrompt?: string;
  roleId: string;
  selectedNodeId?: string;
  /** The two strips' memories and what can be done with them (the workspace only). */
  strips?: BrainStripActions & { recent: BrainStripRecent[]; checkup: CheckupItem[] };
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BrainScene | null>(null);
  const clickedRef = useRef<string | undefined>(undefined);
  // Flying to a memory from outside (list, search) is not a click: it must not call onSelect —
  // the settings preview opens the workspace on a click, so closing the workspace reopened it (12-02).
  const flyingRef = useRef(false);
  const flyTo = (id: string) => {
    flyingRef.current = true;
    try { sceneRef.current?.focusMemory(id); } finally { flyingRef.current = false; }
  };
  const onSelectRef = useRef(props.onSelect);
  onSelectRef.current = props.onSelect;
  const picksRef = useRef<BrainPick[]>([]);
  const pick = (id: string) => { picksRef.current = [...picksRef.current, { at: Date.now(), id }].slice(-2); };
  const onCategoryRef = useRef(props.onCategoryChange);
  onCategoryRef.current = props.onCategoryChange;
  // The scene is built anew when a memory is added or moved: then back to where you were.
  const resumeRef = useRef<{ category: string; roleId: string } | null>(null);
  const selectedRef = useRef(props.selectedNodeId);
  selectedRef.current = props.selectedNodeId;
  const categoryIn = (levels: BrainLevel[]) => levels.find((level) => level.kind === 'galaxy')?.name ?? null;
  const [path, setPath] = useState<BrainLevel[]>([]);
  const [opened, setOpened] = useState<string>('');
  const [neuronsHere, setNeuronsHere] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [openStrip, setOpenStrip] = useState<'memory' | 'delete' | null>(null);
  const [look, setLookState] = useState<Look | null>(null);
  const [theme, setThemeState] = useState<BrainTheme>(() => readSaved(props.roleId).theme ?? 'amber');
  const [growth, setGrowthState] = useState(1);
  const [day, setDay] = useState(0);
  // Rebuilding the scene (回到今天, 恢复默认) without changing what it is made of.
  const [generation, setGeneration] = useState(0);
  // Rebuilt only when what the brain is made of changes (which memories, where they sit, links),
  // not on every keystroke in a memory's text, so the view does not jump back while editing.
  const shapeKey = useMemo(() => {
    const notes = brainMemoryNodes(props.graph);
    return [
      props.roleId,
      notes.map((node) => `${node.nodeId}:${node.type}:${node.parentNodeId ?? ''}:${node.tags[0]?.label ?? ''}:${node.protected ? 1 : 0}`).join('|'),
      props.graph.edges.length,
    ].join('#');
  }, [props.graph, props.roleId]);
  const coreText = props.personaPrompt?.trim() || props.personaName || '';
  // The living brain: warm memories glow, refreshed when a conversation warms them and every minute (they cool).
  const activity = useNeuralActivity(props.roleId);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  const warm = useMemo(() => warmMemories(activity, Math.max(clock, Date.now())), [activity, clock]);
  const learnedCount = useMemo(() => Object.keys(activity.links).filter((key) => learnedWeight(activity, key, Date.now()) >= LIVING_BRAIN.learnedLinkMin).length, [activity, clock]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const { data } = brainFromGraph(props.graph);
    if (!data.galaxies.length) data.galaxies.push({ clusters: [{ galaxyId: 'g0', id: 'g0c0', memories: [], name: '还没有记忆' }], hue: 0.1, id: 'g0', name: '还没有记忆' });
    let scene: BrainScene | null = null;
    scene = new BrainScene(host, data, {
      coreText,
      live: true,
      onLevelChange: (next) => {
        setPath(next);
        setOpened('');
        onCategoryRef.current?.(categoryIn(next));
        if (scene) { setNeuronsHere(scene.neuronsHere()); setLookState(scene.getLook()); }
      },
      onSelect: (memory) => {
        setOpened(memory ? memory.summary : '');
        if (!memory || flyingRef.current) return;
        clickedRef.current = memory.id;
        pick(memory.id);
        onSelectRef.current(memory.id);
      },
      onSelectCore: () => { pick('core'); onSelectRef.current(personaNodeId(props.roleId)); },
      onOpenStrip: (kind) => { setOpenStrip(kind); if (kind) { setMenuOpen(false); setSearchOpen(false); } },
    });
    sceneRef.current = scene;
    // Her saved look and colour (the size of the level you are in is taken from the per-level sizes).
    const saved = readSaved(props.roleId);
    if (saved.look) { const { neuronSize: _current, ...rest } = saved.look; void _current; scene.setLook(rest); }
    scene.setTheme(saved.theme ?? 'amber');
    setThemeState(saved.theme ?? 'amber');
    setLookState(scene.getLook());
    setGrowthState(1);
    setDay(scene.day);
    // For checking it in development (counts, levels) without reading her memories on screen.
    if (import.meta.env.DEV) (window as unknown as { __brainLive?: BrainScene }).__brainLive = scene;
    setPath(scene.path);
    setOpened('');
    setOpenStrip(null);
    const resume = resumeRef.current;
    resumeRef.current = null;
    if (resume?.roleId === props.roleId && scene.enterCategory(resume.category)) { if (selectedRef.current) flyTo(selectedRef.current); } else onCategoryRef.current?.(null);
    setNeuronsHere(scene.neuronsHere());
    const observer = new ResizeObserver(() => scene?.fitToContainer());
    observer.observe(host);
    return () => {
      observer.disconnect();
      const category = scene ? categoryIn(scene.path) : null;
      resumeRef.current = category ? { category, roleId: props.roleId } : null;
      scene?.dispose();
      sceneRef.current = null;
    };
  }, [shapeKey, coreText, generation]);

  // Sent from the list: there, also when that memory is already the open one.
  useEffect(() => {
    const to = props.goTo;
    // An old one is still there when the view is opened again: that is no new wish.
    if (!to || !sceneRef.current || Date.now() - to.at > 1000) return;
    if (to.memory) { clickedRef.current = to.memory; flyTo(to.memory); } else if (!to.category || !sceneRef.current.enterCategory(to.category)) sceneRef.current.goTo(0);
  }, [props.goTo]);

  // Picked elsewhere (a link, the check-up): fly to it (a click in the brain itself already shows it).
  useEffect(() => {
    const id = props.selectedNodeId;
    if (!id || id === clickedRef.current) return;
    clickedRef.current = id;
    flyingRef.current = true;
    try { sceneRef.current?.showMemory(id); } finally { flyingRef.current = false; }
  }, [props.selectedNodeId]);

  useEffect(() => {
    if (props.highlightNodeIds?.size) sceneRef.current?.highlight(props.highlightNodeIds);
  }, [props.highlightNodeIds]);

  useEffect(() => {
    sceneRef.current?.setWarmth(new Map(warm.map((item) => [item.nodeId, item.charge / LIVING_BRAIN.maxCharge])));
  }, [warm, shapeKey, generation]);

  const recentCount = props.strips?.recent.length ?? 0;
  const checkupCount = props.strips?.checkup.length ?? 0;
  useEffect(() => {
    sceneRef.current?.setStripCounts({ delete: checkupCount, memory: recentCount });
  }, [recentCount, checkupCount, shapeKey, coreText, generation]);
  const toggleStrip = (kind: 'memory' | 'delete' | null) => {
    const scene = sceneRef.current;
    if (!scene) return;
    // The strips can only be opened on the whole brain: go back up first.
    if (kind && scene.path.length > 1) scene.goTo(0);
    scene.openStrip(kind);
  };

  const saveLook = (nextTheme = theme) => {
    const scene = sceneRef.current;
    if (scene) writeSaved(props.roleId, { look: scene.getLook(), theme: nextTheme });
  };
  const changeLook = (key: typeof SLIDERS[number]['key'], value: number) => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setLook({ [key]: value });
    setLookState(scene.getLook());
  };
  const resetLook = () => {
    writeSaved(props.roleId, null);
    setGeneration((value) => value + 1);
  };
  const results = query.trim() && sceneRef.current ? sceneRef.current.search(query).slice(0, 8) : [];
  const levelKind = path[path.length - 1]?.kind ?? 'brain';

  return (
    <div className="relative h-full w-full overflow-hidden bg-black" data-brain-memory-view>
      <div ref={hostRef} className="absolute inset-0" onDoubleClick={() => { if (pickedTwice(picksRef.current, Date.now())) props.onOpenEditor?.(); }} />

      {/* Where you are, down to the memory you opened, and how many neurons are here. */}
      <div data-brain-where className={`absolute ${props.belowTopLeftBar ? 'left-3 top-[52px]' : 'left-2 top-2'} z-10 flex max-w-[62%] flex-wrap items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-2xs text-amber-100`}>
        <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
        <span className="text-amber-200/70">当前位置</span>
        {path.map((item, index) => (
          <button key={item.id} type="button" onClick={() => sceneRef.current?.goTo(index)} className={index === path.length - 1 && !opened ? 'font-semibold text-white' : 'text-amber-200/80 hover:text-white'}>
            {index ? '› ' : ''}{item.name}
          </button>
        ))}
        {opened ? <span className="truncate font-semibold text-white">› {opened.length > 14 ? `${opened.slice(0, 13)}…` : opened}</span> : null}
        <span data-brain-count className="text-amber-200/70">· {LEVEL_HERE[levelKind]}共 {neuronsHere.toLocaleString('zh-CN')} 个神经元</span>
      </div>

      {/* Moving around, search, and the gear menu. */}
      <div className="absolute right-2 top-2 z-20 flex items-center gap-1">
        {path.length > 1 ? <button type="button" className={BUTTON} onClick={() => sceneRef.current?.back()} title="回上一层"><ChevronLeft className="h-3.5 w-3.5" />回上一层</button> : null}
        <button type="button" className={BUTTON} onClick={() => sceneRef.current?.enterCore()} title="核心视角"><Orbit className="h-3.5 w-3.5" />核心视角</button>
        <button type="button" className={BUTTON} aria-label="在大脑里搜索" title="在大脑里搜索" onClick={() => { setSearchOpen(!searchOpen); setMenuOpen(false); setQuery(''); if (openStrip) toggleStrip(null); }}><Search className="h-3.5 w-3.5" /></button>
        <button type="button" className={BUTTON} aria-label="大脑设置" title="大脑设置" onClick={() => { setMenuOpen(!menuOpen); setSearchOpen(false); if (openStrip) toggleStrip(null); }}><Settings2 className="h-3.5 w-3.5" /></button>
      </div>

      {searchOpen ? (
        <div data-brain-search className="absolute right-2 top-11 z-20 w-64 rounded-md bg-black/80 p-2 text-2xs text-amber-100 shadow-lg">
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜记忆或话题，点结果飞过去" className="h-7 w-full rounded border border-amber-200/30 bg-black/60 px-2 text-amber-50 outline-none focus:border-amber-300" />
          {query.trim() ? (
            <div className="mt-1 max-h-60 overflow-y-auto">
              {results.length ? results.map((memory) => (
                <button key={memory.id} type="button" className="block w-full truncate rounded px-1.5 py-1 text-left hover:bg-amber-200/10" onClick={() => { flyTo(memory.id); clickedRef.current = memory.id; onSelectRef.current(memory.id); setSearchOpen(false); }}>
                  {memory.summary}
                </button>
              )) : <div className="px-1.5 py-1 text-amber-200/60">没有找到</div>}
            </div>
          ) : null}
        </div>
      ) : null}

      {menuOpen && look ? (
        <div data-brain-menu className="absolute right-2 top-11 z-20 w-64 space-y-2 rounded-md bg-black/80 p-3 text-2xs text-amber-100 shadow-lg">
          <div className="flex items-center justify-between font-semibold"><span>大脑设置</span><button type="button" aria-label="关闭" onClick={() => setMenuOpen(false)} className="rounded p-0.5 hover:bg-amber-200/10"><X className="h-3 w-3" /></button></div>
          {SLIDERS.map((slider) => {
            const value = look[slider.key];
            return (
              <label key={slider.key} className="block">
                <span className="flex justify-between"><span>{slider.label}{slider.key === 'neuronSize' ? `（${LEVEL_NAMES[levelKind]}）` : ''}</span><span className="tabular-nums">{slider.key === 'neuronSize' ? `×${value}` : Number(value).toFixed(2)}</span></span>
                <input type="range" min={slider.min} max={slider.max} step={slider.step} value={value} className="w-full accent-amber-400"
                  onChange={(event) => changeLook(slider.key, Number(event.target.value))}
                  onPointerUp={() => saveLook()} onKeyUp={() => saveLook()} />
              </label>
            );
          })}
          <div className="text-amber-200/60">点大小每一层各记各的：在全脑、大类、话题里分别调。</div>
          <div className="flex items-center gap-1">
            <span className="mr-1">颜色</span>
            {THEMES.map(([value, label]) => (
              <button key={value} type="button" onClick={() => { sceneRef.current?.setTheme(value); setThemeState(value); saveLook(value); }} className={`rounded px-2 py-0.5 ${theme === value ? 'bg-amber-300 text-black' : 'bg-amber-200/10 hover:bg-amber-200/20'}`}>{label}</button>
            ))}
          </div>
          <label className="block border-t border-amber-200/20 pt-2">
            <span className="flex justify-between"><span>记忆量（按记住的先后回放）</span><span className="tabular-nums">{Math.round(growth * 100)}%</span></span>
            <input type="range" min={0} max={1} step={0.01} value={growth} className="w-full accent-amber-400"
              onChange={(event) => { const value = Number(event.target.value); sceneRef.current?.setGrowth(value); setGrowthState(value); setNeuronsHere(sceneRef.current?.neuronsHere() ?? 0); }} />
          </label>
          <div className="flex items-center gap-1">
            <span className="flex-1">{day ? `预演：往后 ${day.toFixed(1).replace(/\.0$/u, '')} 天（新神经元慢慢变小）` : '今天'}</span>
            <button type="button" className="rounded bg-amber-200/10 px-2 py-0.5 hover:bg-amber-200/20" onClick={() => { sceneRef.current?.advanceDays(0.5); setDay(sceneRef.current?.day ?? 0); }}>过半天</button>
            {day ? <button type="button" className="rounded bg-amber-200/10 px-2 py-0.5 hover:bg-amber-200/20" onClick={() => setGeneration((value) => value + 1)}>回到今天</button> : null}
          </div>
          <div data-brain-living className="border-t border-amber-200/20 pt-2">
            <div>近期活动：{warm.length} 条记忆还热着 · 学会了 {learnedCount} 条连线</div>
            <div className="text-amber-200/60">聊到的记忆会热几个小时（亮一点），下次更容易想起；常一起想起的记忆会自己连起来，不用就慢慢淡掉。只改这些，不改记忆内容。</div>
            {warm.length || learnedCount ? <button type="button" className="mt-1 w-full rounded bg-amber-200/10 py-1 hover:bg-amber-200/20" onClick={() => clearNeuralActivity(props.roleId)}>清空近期活动（回到普通回忆）</button> : null}
          </div>
          <button type="button" className="w-full rounded bg-amber-200/10 py-1 hover:bg-amber-200/20" onClick={resetLook}>恢复默认（大小、亮度、光晕、门槛、颜色）</button>
        </div>
      ) : null}

      {props.strips && openStrip ? (
        <BrainStripPanel
          {...props.strips}
          kind={openStrip}
          onClose={() => toggleStrip(null)}
          onOpen={(nodeId) => { clickedRef.current = nodeId; props.strips?.onOpen(nodeId); }}
        />
      ) : null}
      {props.strips ? (
        <div data-brain-strip-chips className="absolute bottom-2 right-2 z-10 flex gap-1">
          <button type="button" className={`${BUTTON} ${openStrip === 'memory' ? 'bg-amber-300/30 text-white' : ''}`} onClick={() => toggleStrip(openStrip === 'memory' ? null : 'memory')} title="这两天新记下的记忆">记忆条 {recentCount}</button>
          <button type="button" className={`${BUTTON} ${openStrip === 'delete' ? 'bg-amber-300/30 text-white' : ''} ${checkupCount ? 'text-orange-200' : ''}`} onClick={() => toggleStrip(openStrip === 'delete' ? null : 'delete')} title="可能不对了、等你决定的记忆">删除条 {checkupCount}</button>
        </div>
      ) : null}

      <div className={`pointer-events-none absolute bottom-2 left-2 z-10 truncate rounded bg-black/50 px-2 py-0.5 text-2xs text-amber-100/70 ${props.strips ? 'max-w-[calc(100%-11rem)]' : 'max-w-[calc(100%-1rem)]'}`}>
        {props.editorClosed ? '双击一条记忆打开编辑区 · ' : ''}点星系飞进去 · 滚轮缩放 / 进出 · 点中间的金球看她的人格{props.strips ? ' · 点两条光带看上面的记忆' : ''}
      </div>
    </div>
  );
}
