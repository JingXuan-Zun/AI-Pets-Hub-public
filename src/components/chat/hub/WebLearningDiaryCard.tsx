import { useEffect, useState } from 'react';
import { Globe, Trash2 } from 'lucide-react';
import { dayKey, LEARNING_DIRECTION_LABELS } from '../../../web-learning/webLearningRules';
import { DEFAULT_DAILY_BUDGET_YUAN } from '../../../web-learning/webLearningSettings';
import { PHONE_CHANNEL_LABELS } from '../../../web-learning/phoneShare';
import { useWebLearningState, webLearningStore, type LearningDiaryEntry } from '../../../web-learning/webLearningStore';

const CARD_CLASS = 'rounded-2xl border border-white/80 hub-glass-card p-4 shadow-[0_10px_30px_rgba(158,84,140,0.12)]';
const STATUS_NOTE: Record<LearningDiaryEntry['status'], string> = { done: '', failed: '没学成', stopped: '中途停了' };

function when(time: number) {
  const date = new Date(time);
  const today = dayKey(Date.now()) === dayKey(time);
  const time24 = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return today ? `今天 ${time24}` : `${date.getMonth() + 1}/${date.getDate()} ${time24}`;
}

/** One entry; the trash icon asks once more (确认删除？) before it deletes. */
function DiaryItem({ entry }: { entry: LearningDiaryEntry }) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return undefined;
    const timer = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirming]);
  return (
    <li className="group rounded-xl bg-white/55 px-3 py-2" data-web-learning-entry={entry.id}>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate">{when(entry.startedAt)} · {entry.petName}{entry.invited?.length ? `、${entry.invited.join('、')}` : ''} · {entry.site}{STATUS_NOTE[entry.status] ? ` · ${STATUS_NOTE[entry.status]}` : ''}</span>
        {confirming ? (
          <span className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => webLearningStore.removeEntry(entry.id)} className="rounded-full bg-destructive px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-destructive/85">确认删除</button>
            <button type="button" onClick={() => setConfirming(false)} className="rounded-full px-1.5 py-0.5 text-[10px] hover:bg-black/5">取消</button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="shrink-0 rounded-full p-1 opacity-60 hover:bg-black/5 hover:text-destructive group-hover:opacity-100" title="删除这条" aria-label="删除这条">
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
      {entry.direction || entry.field ? (
        <div className="mt-1 flex flex-wrap gap-1">
          {entry.direction ? <span className="rounded-full bg-primary/12 px-1.5 py-px text-[10px] font-semibold text-primary">{LEARNING_DIRECTION_LABELS[entry.direction]}</span> : null}
          {entry.field ? <span className="rounded-full bg-white/70 px-1.5 py-px text-[10px] text-foreground/70">{entry.field}</span> : null}
        </div>
      ) : null}
      <div className="mt-0.5 text-xs font-semibold text-foreground">{entry.topic}</div>
      <p className="mt-0.5 text-xs leading-relaxed text-foreground/80">{entry.summary}</p>
      {entry.shares.length ? (
        <ul className="mt-1 space-y-0.5">
          {entry.shares.map((share) => (
            <li key={`${share.url}${share.title}`} className="text-[11px]">
              {share.url ? <a href={share.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">{share.title}</a> : share.title}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-1 text-[10px] text-muted-foreground">
        读了 {entry.pages.length} 页 · 花了 ¥{entry.costYuan.toFixed(2)}{entry.sentTo ? ` · 已发到${PHONE_CHANNEL_LABELS[entry.sentTo]}` : ''}{entry.memoriesProposed ? ` · 想记住 ${entry.memoriesProposed} 条（在聊天窗口左边等你认可）` : ''}
      </div>
    </li>
  );
}

/** 上网日记 on the home page (user, 2026-11-20: under 快捷操作). */
export function WebLearningDiaryCard() {
  const state = useWebLearningState();
  const spent = state.spent[dayKey(Date.now())] ?? 0;
  const budget = state.budgetYuan ?? DEFAULT_DAILY_BUDGET_YUAN;
  const entries = [...state.entries].sort((a, b) => b.startedAt - a.startedAt);
  return (
    <section className={`${CARD_CLASS} flex min-h-[140px] flex-1 flex-col`} data-web-learning-diary="">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground"><Globe className="h-4 w-4 text-primary" />上网日记</h3>
        <span className="rounded-full bg-white/60 px-2 py-0.5 text-[11px] font-semibold text-foreground/75" title={`所有角色加起来每天 ¥${budget}（按偏贵的价格估算），可以在 设置 → 扩展 → 插件 → 上网学习 里改`}>今天 ¥{spent.toFixed(2)} / ¥{budget}</span>
      </div>
      {entries.length ? (
        <ul className="custom-scrollbar mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {entries.map((entry) => <DiaryItem key={entry.id} entry={entry} />)}
        </ul>
      ) : (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">还没有。她想上网学点东西时会先问你，你同意了她才去；学完会在这里记下去了哪、看了什么、花了多少。</p>
      )}
    </section>
  );
}
