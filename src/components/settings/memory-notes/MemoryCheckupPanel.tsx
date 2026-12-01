import { useState } from 'react';
import { CHECKUP_GROUPS, type CheckupItem } from '../../../neural-memory/memoryCheckup';

// 记忆体检 (memory lifecycle step 6): what is waiting on the user, in one place.

const BUTTON = 'shrink-0 rounded border border-border px-1.5 py-0.5 text-2xs hover:bg-black/5 disabled:opacity-50';

export function MemoryCheckupPanel(props: {
  items: CheckupItem[];
  onOpen: (nodeId: string) => void;
  onStillRight: (nodeId: string) => void;
  onMakePermanent: (nodeId: string) => Promise<unknown>;
  onDelete: (nodeIds: string[]) => Promise<void>;
}) {
  const [busy, setBusy] = useState('');
  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    try { await action(); } finally { setBusy(''); }
  };
  if (!props.items.length) {
    return <div data-memory-checkup className="flex h-full items-center justify-center text-sm text-muted-foreground">都看过了，没有要你拿主意的记忆。</div>;
  }
  return (
    <div data-memory-checkup className="mx-auto max-w-3xl space-y-4 px-6 py-5">
      <div>
        <div className="text-sm font-semibold">记忆体检</div>
        <div className="text-2xs text-muted-foreground">这些记忆可能已经不对了。她不会自己改或删，你来决定；点“还对”以后它就不再算过时、不再变淡。</div>
      </div>
      {CHECKUP_GROUPS.map((group) => {
        const items = props.items.filter((item) => item.kind === group.kind);
        if (!items.length) return null;
        return (
          <section key={group.kind} data-checkup-group={group.kind} className="space-y-1">
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-semibold">{group.title}（{items.length}）</span>
              <span className="min-w-0 flex-1 text-2xs text-muted-foreground">{group.hint}</span>
              {items.length > 1 ? (
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    if (window.confirm(`把“${group.title}”这 ${items.length} 条都删掉？删了就找不回来了。`)) void run(`all:${group.kind}`, () => props.onDelete(items.map((item) => item.nodeId)));
                  }}
                  className={`${BUTTON} text-destructive`}
                >
                  这组都删
                </button>
              ) : null}
            </div>
            <ul className="space-y-1">
              {items.map((item) => (
                <li key={item.nodeId} data-checkup-item className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-black/5">
                  <button type="button" onClick={() => props.onOpen(item.nodeId)} className="min-w-0 flex-1 text-left" title="打开这条">
                    <span className="block truncate">{item.text}</span>
                    <span className="block text-2xs text-muted-foreground">{item.why}</span>
                  </button>
                  {item.kind !== 'past-plan' ? (
                    <button type="button" disabled={Boolean(busy)} onClick={() => props.onStillRight(item.nodeId)} className={BUTTON} title="现在还是这样：记在来历里，之后不再算过时、不再变淡">
                      {item.kind === 'faded' ? '还要' : '还对'}
                    </button>
                  ) : null}
                  {item.kind === 'faded' ? (
                    <button type="button" disabled={Boolean(busy)} onClick={() => void run(item.nodeId, () => props.onMakePermanent(item.nodeId))} className={BUTTON} title="设成永久：永远不会变淡">
                      设为永久
                    </button>
                  ) : null}
                  <button type="button" disabled={Boolean(busy)} onClick={() => props.onOpen(item.nodeId)} className={BUTTON}>
                    {item.kind === 'past-plan' ? '改成结果' : '改'}
                  </button>
                  <button type="button" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`删掉“${item.text.slice(0, 40)}”？删了就找不回来了。`)) void run(item.nodeId, () => props.onDelete([item.nodeId])); }} className={`${BUTTON} text-destructive`}>
                    删
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
