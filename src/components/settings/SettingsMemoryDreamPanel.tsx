import type { CSSProperties } from 'react';
import { Button } from '../../../components/ui/button';
import type { CharacterMemoryState, MemoryDreamReport } from '../../character-memory/characterMemoryTypes';
import { MemoryPanel } from './SettingsCharacterMemorySection';

// 做梦 (character-memory/memoryDreaming.ts): what she changed when she last read back the chat,
// and a button to have her do it now.

const smallButtonClassName = 'h-7 rounded-full border border-border/70 px-3 text-2xs text-muted-foreground disabled:cursor-not-allowed disabled:opacity-40';

function formatTime(timestamp: number) {
  return timestamp > 0
    ? new Date(timestamp).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '—';
}

function ReportList({ items, title }: { items: string[]; title: string }) {
  if (!items.length) return null;
  return (
    <div>
      <div className="text-2xs font-bold text-muted-foreground">{title}</div>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed">
        {items.map((text, index) => <li key={index}>{text}</li>)}
      </ul>
    </div>
  );
}

function DreamReportView({ report }: { report: MemoryDreamReport }) {
  const nothing = !report.added.length && !report.fixed.length && !report.merged.length && !report.unsure.length;
  return (
    <div className="space-y-2 rounded-sm border border-border/60 bg-background/40 p-3">
      <div className="text-2xs text-muted-foreground">
        {formatTime(report.at)} · {report.messages ? `读了 ${report.messages} 条聊天（${formatTime(report.from)} 到 ${formatTime(report.until)}）` : '没有新的聊天'}
      </div>
      {report.via && (report.added.length || report.fixed.length) ? (
        <div className="text-2xs text-muted-foreground">
          {report.via === 'auto' ? '知识记忆：已经自动记住，改正的那条以前的说法留在“来历”里。' : '知识记忆：放在记忆提议里，等你点“记住”。'}
        </div>
      ) : null}
      {nothing ? <div className="text-xs text-muted-foreground">{report.messages ? '都对得上，没有要改的。' : '这次没什么可整理的。'}</div> : null}
      <ReportList title="补上漏记的" items={report.added} />
      <ReportList title="改正的" items={report.fixed.map((entry) => `${entry.before} → ${entry.after}`)} />
      <ReportList title="合并的" items={report.merged.map((entry) => `${entry.from.join(' ＋ ')} → ${entry.into}`)} />
      <ReportList title="拿不准，你看一眼" items={report.unsure} />
      {report.pages?.length ? <div className="text-2xs text-muted-foreground">重写了 {report.pages.length} 个主题页：{report.pages.join('、')}（记忆列表里点开主题能看到）</div> : null}
    </div>
  );
}

export function SettingsMemoryDreamPanel({
  noDragRegionStyle,
  onUpdateState,
  state,
}: {
  noDragRegionStyle?: CSSProperties;
  onUpdateState: (next: CharacterMemoryState) => void;
  state: CharacterMemoryState;
}) {
  const dream = state.dream;
  const waiting = Boolean(dream?.requestedAt && dream.requestedAt > dream.lastAt);
  const [latest, ...older] = dream?.reports ?? [];
  return (
    <MemoryPanel
      title="回头整理（做梦）"
      description="每天一次，电脑空闲时（或第二天开机后）她回头把私聊原话过一遍，对照记忆：补上漏记的、改正记错或后来变了的、合并重复的。每条补记和改正都要有你的原话做依据；你手动写的、置顶的、亲口认可过的不会动。提示词人格整理前的样子可以用“自动记忆”上的“撤销上次改动”恢复；知识记忆人格的改动走记忆提议，自动记住关掉时会先问你。"
      summary={dream?.lastAt ? `上次 ${formatTime(dream.lastAt)}` : '还没整理过'}
      noDragRegionStyle={noDragRegionStyle}
      actions={(
        <Button
          type="button" variant="ghost" size="sm" className={smallButtonClassName}
          disabled={waiting}
          title="不等空闲，一分钟内就整理一次（需要桌宠开着）"
          onClick={() => onUpdateState({ ...state, dream: { coveredUntil: 0, lastAt: 0, reports: [], ...dream, requestedAt: Date.now() } })}
        >
          {waiting ? '等她整理…' : '现在整理一次'}
        </Button>
      )}
    >
      {latest ? <DreamReportView report={latest} /> : <div className="text-2xs text-muted-foreground">还没有整理记录。</div>}
      {older.length ? (
        <details>
          <summary className="cursor-pointer text-2xs text-muted-foreground">更早的 {older.length} 次</summary>
          <div className="mt-2 space-y-2">{older.map((report) => <DreamReportView key={report.at} report={report} />)}</div>
        </details>
      ) : null}
    </MemoryPanel>
  );
}
