import { ArrowLeftRight } from 'lucide-react';
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

// The memory workspace's layout (user, 12-01): drag the dividers to make the list, the editor and
// the 3D view wider or narrower, and swap the editor and the view (the view can sit in the middle).
// Remembered per computer (localStorage); double-click a divider for the default width.

const STORAGE_KEY = 'desktop-pet.memory-workspace-layout.v1';
export const LIST_WIDTH = { default: 260, max: 520, min: 180 } as const;
/** Each of the two big panes keeps at least this much. */
export const PANE_MIN = 300;

export interface WorkspaceLayout {
  listWidth: number;
  /** Width of the pane right after the list; null = share the room (about half each). */
  firstWidth: number | null;
  /** true = the 3D view is in the middle and the editor on the right. */
  viewFirst: boolean;
}

const DEFAULT_LAYOUT: WorkspaceLayout = { firstWidth: null, listWidth: LIST_WIDTH.default, viewFirst: false };

function readLayout(): WorkspaceLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as Partial<WorkspaceLayout> | null;
    if (!saved || typeof saved !== 'object') return DEFAULT_LAYOUT;
    return {
      firstWidth: typeof saved.firstWidth === 'number' && Number.isFinite(saved.firstWidth) ? saved.firstWidth : null,
      listWidth: clamp(typeof saved.listWidth === 'number' ? saved.listWidth : LIST_WIDTH.default, LIST_WIDTH.min, LIST_WIDTH.max),
      viewFirst: saved.viewFirst === true,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function useWorkspaceLayout() {
  const [layout, setLayout] = useState<WorkspaceLayout>(readLayout);
  const update = useCallback((patch: Partial<WorkspaceLayout>) => {
    setLayout((current) => {
      const next = { ...current, ...patch };
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* the layout just is not remembered */ }
      return next;
    });
  }, []);
  return { layout, update };
}

/** A vertical divider you drag sideways; reports the new width from the width it had when the drag began. */
export function WorkspaceDivider(props: {
  label: string;
  startWidth: () => number;
  onResize: (width: number) => void;
  onReset: () => void;
  onSwap?: () => void;
  swapTitle?: string;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [active, setActive] = useState(false);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { width: props.startWidth(), x: event.clientX };
    setActive(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current) props.onResize(drag.current.width + event.clientX - drag.current.x);
  };
  const stop = () => { drag.current = null; setActive(false); };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      title={`${props.label}：拖动调宽窄，双击恢复默认`}
      data-workspace-divider
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={props.onReset}
      className={`group relative z-10 w-1.5 shrink-0 cursor-col-resize select-none transition-colors ${active ? 'bg-primary/40' : 'bg-border/70 hover:bg-primary/25'}`}
    >
      {props.onSwap ? (
        <button
          type="button"
          data-workspace-swap
          title={props.swapTitle}
          aria-label={props.swapTitle}
          onClick={props.onSwap}
          className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm opacity-70 hover:text-primary hover:opacity-100 group-hover:opacity-100"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
