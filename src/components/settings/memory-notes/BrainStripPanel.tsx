import { useState } from 'react';
import { X } from 'lucide-react';
import { CHECKUP_GROUPS, type CheckupItem } from '../../../neural-memory/memoryCheckup';

/**
 * What is on the two strips of the 3D brain (2026-12-02, user: wire them in with real memories).
 * 记忆条: her newest memories, already in use but still easy to change these first days.
 * 删除条: what the 体检 flagged (past plans, old updates, faded, shaky growths). Nothing here
 * is deleted on its own: the user decides, one by one.
 */

export interface BrainStripRecent { nodeId: string; text: string; notedAt: number; permanent: boolean }

export interface BrainStripActions {
  onOpen: (nodeId: string) => void;
  onStillRight: (nodeId: string) => void;
  onMakePermanent: (nodeId: string) => Promise<unknown>;
  onDelete: (nodeIds: string[]) => Promise<void>;
}

const BUTTON = 'shrink-0 rounded bg-amber-200/10 px-1.5 py-0.5 text-2xs hover:bg-amber-200/20 disabled:opacity-50';

function when(at: number, now: number) {
  const hours = Math.floor((now - at) / 3_600_000);
  if (hours < 1) return '刚记下';
  if (hours < 24) return `${hours} 小时前记下`;
  return `${Math.floor(hours / 24)} 天前记下`;
}

export function BrainStripPanel(props: BrainStripActions & {
  kind: 'memory' | 'delete';
  recent: BrainStripRecent[];
  checkup: CheckupItem[];
  onClose: () => void;
}) {
  const [busy, setBusy] = useState('');
  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    try { await action(); } finally { setBusy(''); }
  };
  const remove = (nodeId: string, text: string) => {
    if (window.confirm(`删掉“${text.slice(0, 40)}”？删了就找不回来了。`)) void run(nodeId, () => props.onDelete([nodeId]));
  };
  const now = Date.now();
  const memory = props.kind === 'memory';
  const count = memory ? props.recent.length : props.checkup.length;
  return (
    <div data-brain-strip-panel={props.kind} className="absolute bottom-9 right-2 top-11 z-20 flex w-72 flex-col rounded-md bg-black/80 text-2xs text-amber-100 shadow-lg">
      <div className="flex items-center justify-between px-3 pt-2 font-semibold">
        <span>{memory ? `记忆条 · ${count} 条新记的` : `删除条 · ${count} 条等你决定`}</span>
        <button type="button" aria-label="关闭" onClick={props.onClose} className="rounded p-0.5 hover:bg-amber-200/10"><X className="h-3 w-3" /></button>
      </div>
      <div className="px-3 pb-1 text-amber-200/60">
        {memory
          ? '这两天新记下的记忆。她已经在用了，趁刚记下再看一眼：不对就改，要一直记着就设为永久，不要就删。'
          : '体检觉得可能不对了的记忆。她不会自己删，你来决定：还对 / 还要就留着，不要了就删。永久记忆不会到这里。'}
      </div>
      <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!count ? (
          <div className="px-1 py-3 text-amber-200/60">{memory ? '这两天没有新记的记忆。' : '没有要你拿主意的记忆。'}</div>
        ) : memory ? (
          <ul className="space-y-1">
            {props.recent.map((item) => (
              <li key={item.nodeId} data-strip-item className="rounded px-1.5 py-1 hover:bg-amber-200/10">
                <button type="button" onClick={() => props.onOpen(item.nodeId)} className="block w-full text-left" title="打开这条">
                  <span className="line-clamp-2">{item.text}</span>
                  <span className="text-amber-200/60">{when(item.notedAt, now)}{item.permanent ? ' · 永久' : ''}</span>
                </button>
                <div className="mt-0.5 flex gap-1">
                  <button type="button" disabled={Boolean(busy)} className={BUTTON} onClick={() => props.onOpen(item.nodeId)}>改</button>
                  {!item.permanent ? <button type="button" disabled={Boolean(busy)} className={BUTTON} onClick={() => void run(item.nodeId, () => props.onMakePermanent(item.nodeId))}>设为永久</button> : null}
                  <button type="button" disabled={Boolean(busy)} className={`${BUTTON} text-red-300`} onClick={() => remove(item.nodeId, item.text)}>删</button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          CHECKUP_GROUPS.map((group) => {
            const items = props.checkup.filter((item) => item.kind === group.kind);
            if (!items.length) return null;
            return (
              <section key={group.kind} data-strip-group={group.kind} className="mb-2">
                <div className="px-1.5 py-0.5 font-semibold text-amber-200">{group.title}（{items.length}）</div>
                <ul className="space-y-1">
                  {items.map((item) => (
                    <li key={item.nodeId} data-strip-item className="rounded px-1.5 py-1 hover:bg-amber-200/10">
                      <button type="button" onClick={() => props.onOpen(item.nodeId)} className="block w-full text-left" title="打开这条">
                        <span className="line-clamp-2">{item.text}</span>
                        <span className="text-amber-200/60">{item.why}</span>
                      </button>
                      <div className="mt-0.5 flex gap-1">
                        {item.kind !== 'past-plan' ? <button type="button" disabled={Boolean(busy)} className={BUTTON} title="现在还是这样：之后不再算过时、不再变淡" onClick={() => props.onStillRight(item.nodeId)}>{item.kind === 'faded' ? '还要' : '还对'}</button> : null}
                        {item.kind === 'faded' ? <button type="button" disabled={Boolean(busy)} className={BUTTON} onClick={() => void run(item.nodeId, () => props.onMakePermanent(item.nodeId))}>设为永久</button> : null}
                        <button type="button" disabled={Boolean(busy)} className={BUTTON} onClick={() => props.onOpen(item.nodeId)}>{item.kind === 'past-plan' ? '改成结果' : '改'}</button>
                        <button type="button" disabled={Boolean(busy)} className={`${BUTTON} text-red-300`} onClick={() => remove(item.nodeId, item.text)}>删</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
