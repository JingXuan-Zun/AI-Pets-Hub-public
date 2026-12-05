import { useState } from 'react';
import { listCapabilityGaps, removeCapabilityGap, setCapabilityGapStatus } from '../../capability-gaps/capabilityGaps';
import { getDesktopPetSlot } from '../../multiPetRoster';
import type { PetConfig } from '../../types';

// Settings → 体检 → 缺的能力 (12-03): what the user asked for and she could not do, with what was
// missing. "复制给开发者" gives the open ones as a ready request.

const day = (at: number) => new Date(at).toLocaleDateString();

export function SettingsCapabilityGapsSection({ localConfig, onCommit }: { localConfig: PetConfig; onCommit: (updater: (config: PetConfig) => PetConfig) => unknown }) {
  const gaps = [...listCapabilityGaps(localConfig)].sort((a, b) => (a.status === b.status ? b.lastAt - a.lastAt : a.status === 'open' ? -1 : 1));
  const open = gaps.filter((gap) => gap.status === 'open');
  const [copied, setCopied] = useState('');

  const copyOpen = async () => {
    const text = ['角色做不到、需要加上的能力：', ...open.map((gap, index) => `${index + 1}. ${gap.wanted}（缺：${gap.missing}；用户要过 ${gap.count} 次，最近 ${day(gap.lastAt)}）`)].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied('已复制，发给开发者就行。');
    } catch {
      setCopied('复制没成功，可以手动选中下面的文字。');
    }
  };

  return (
    <section className="space-y-3 rounded-sm border border-border bg-secondary/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-2xs font-bold uppercase tracking-widest text-primary">缺的能力</div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            你让角色做、她却没有工具或设置能做到的事，她会记在这里，而不是嘴上答应。做不到的原因写在“缺”后面；加上以后点“已加上”。
          </p>
        </div>
        {open.length ? (
          <button type="button" onClick={() => { void copyOpen(); }} className="rounded-sm border border-primary/50 px-3 py-1.5 text-xs text-primary hover:bg-primary/10">
            复制给开发者
          </button>
        ) : null}
      </div>
      {copied ? <p className="text-2xs text-primary">{copied}</p> : null}
      {gaps.length ? (
        <ul className="space-y-2">
          {gaps.map((gap) => (
            <li key={gap.id} className={`rounded-sm border border-border bg-background/30 p-3 ${gap.status === 'done' ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-xs font-semibold text-foreground">{gap.wanted}</p>
                  <p className="mt-1 break-words text-2xs leading-5 text-muted-foreground">缺：{gap.missing}</p>
                  <p className="mt-1 text-2xs text-muted-foreground">
                    {getDesktopPetSlot(localConfig, gap.petId)?.personality.name ?? '角色'} · 要过 {gap.count} 次 · 最近 {day(gap.lastAt)}{gap.status === 'done' ? ' · 已加上' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => onCommit((config) => setCapabilityGapStatus(config, gap.id, gap.status === 'open' ? 'done' : 'open'))} className="rounded-sm border border-border px-2 py-1 text-2xs text-muted-foreground hover:bg-muted">
                    {gap.status === 'open' ? '已加上' : '还没有'}
                  </button>
                  <button type="button" onClick={() => onCommit((config) => removeCapabilityGap(config, gap.id))} className="rounded-sm border border-border px-2 py-1 text-2xs text-muted-foreground hover:bg-muted">删掉</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted-foreground">还没有记下做不到的事。</p>}
    </section>
  );
}
