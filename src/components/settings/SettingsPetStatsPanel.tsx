import { Heart } from 'lucide-react';
import { Slider } from '../../../components/ui/slider';
import type { PetStats } from '../../types';
import { SettingsToggleSwitch } from './SettingsToggleSwitch';

export type PetStatKey = 'affection' | 'hunger' | 'fatigue';

const STAT_META: { dotClass: string; key: PetStatKey; label: string }[] = [
  { dotClass: 'bg-primary', key: 'affection', label: '亲密度' },
  { dotClass: 'bg-warning', key: 'hunger', label: '饥饿度' },
  { dotClass: 'bg-info', key: 'fatigue', label: '疲劳度' },
];

/**
 * 状态参数, beside the preview. The switch (12-29, for weeks with no time to feed anyone) is for all
 * characters: off, hunger and tiredness stay where they are. As that may be at the top,
 * one button then puts all of them right.
 */
export function SettingsPetStatsPanel(props: {
  /** Hunger and tiredness grow by themselves. */
  needsGrow: boolean;
  /** Someone (any character) is hungry or tired at all. */
  someoneNeedsCare: boolean;
  stats: PetStats;
  onCareForAll: () => void;
  onSetNeedsGrow: (needsGrow: boolean) => void;
  onUpdateStat: (key: PetStatKey, value: number | number[]) => void;
}) {
  return (
    <div data-pet-stats-panel className="shrink-0 rounded-lg border border-border bg-card p-3 shadow-sm">
      <div className="mb-1.5 flex items-center gap-1.5 text-2xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
        <Heart className="h-3.5 w-3.5 text-primary" />
        <span className="flex-1">状态参数</span>
        <span title={props.needsGrow ? '所有角色的饥饿和疲劳会自己慢慢涨。关掉就停在现在的数值，也不会喊饿。' : '所有角色的饥饿和疲劳都停住了，不会再涨，也不会喊饿。喂食照样有用。'}>
          <SettingsToggleSwitch checked={props.needsGrow} label="会饿会累" onChange={props.onSetNeedsGrow} />
        </span>
      </div>
      <div className="divide-y divide-border">
        {STAT_META.map((meta) => (
          <div key={meta.key} className="py-1.5">
            <div className="mb-1 flex items-center justify-between text-2xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className={`inline-block h-2 w-2 rounded-full ${meta.dotClass}`} />
                {meta.label}
              </span>
              <span className="font-mono text-foreground">
                {Math.round(props.stats[meta.key])}%
              </span>
            </div>
            <Slider
              value={[props.stats[meta.key]]}
              max={100}
              step={1}
              aria-label={meta.label}
              onValueChange={(value) => props.onUpdateStat(meta.key, value)}
            />
          </div>
        ))}
      </div>
      {!props.needsGrow && props.someoneNeedsCare ? (
        <button
          type="button"
          data-care-for-all
          title="所有角色的饥饿和疲劳都回到 0，之后也不会再涨"
          onClick={props.onCareForAll}
          className="mt-1.5 w-full rounded-md border border-primary/40 bg-primary/10 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
        >
          让她们都吃饱歇好
        </button>
      ) : null}
    </div>
  );
}
