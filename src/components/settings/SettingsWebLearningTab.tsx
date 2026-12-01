import { useState } from 'react';
import type { PetConfig } from '../../types';
import { useWebLearningState, webLearningStore } from '../../web-learning/webLearningStore';
import { dayKey } from '../../web-learning/webLearningRules';
import {
  clampDailyBudget, dailyBudgetOf, DEFAULT_DAILY_BUDGET_YUAN, MAX_DAILY_BUDGET_YUAN, MIN_DAILY_BUDGET_YUAN,
} from '../../web-learning/webLearningSettings';

// The 上网学习 plugin's settings (shown inside its plugin page): the daily cost limit for all
// characters together (user, 2026-11-21: they choose it; ¥3 is only the default). Saves at once.

type CommitConfig = (updater: (config: PetConfig) => PetConfig) => unknown;
const QUICK_AMOUNTS = [1, 3, 5, 10];

export function SettingsWebLearningTab({ localConfig, onCommit }: { localConfig: PetConfig; onCommit: CommitConfig }) {
  const saved = dailyBudgetOf(localConfig.settings);
  const [draft, setDraft] = useState(String(saved));
  const [feedback, setFeedback] = useState('');
  const state = useWebLearningState();
  const spent = state.spent[dayKey(Date.now())] ?? 0;

  const save = (value: unknown) => {
    const next = clampDailyBudget(value);
    setDraft(String(next));
    onCommit((config) => ({ ...config, settings: { ...config.settings, webLearning: { ...config.settings.webLearning, dailyBudgetYuan: next } } }));
    // Every window (the running pet, the home page's diary) sees the new limit at once.
    webLearningStore.setBudget(next);
    setFeedback(Number(value) === next ? `已保存：每天 ¥${next}。` : `已保存：每天 ¥${next}（可以设 ¥${MIN_DAILY_BUDGET_YUAN}～¥${MAX_DAILY_BUDGET_YUAN}）。`);
  };

  return (
    <section className="space-y-4 rounded-sm border border-border bg-secondary/20 p-4" data-web-learning-settings="">
      <div>
        <div className="text-2xs font-bold uppercase tracking-widest text-primary">上网学习</div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          角色有空时会先问你，你同意了才去；学习、看视频、回来跟你说话用的模型都算在每天的额度里。所有角色加在一起算，额度用完今天就不再去，第二天重新算。按偏贵的价格估算，实际花得只会更少。
        </p>
      </div>

      <div className="space-y-2 rounded-sm border border-border bg-background/30 p-3">
        <label className="block text-xs font-semibold text-foreground" htmlFor="web-learning-daily-budget">每天最多花（所有角色合计）</label>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">¥</span>
          <input
            id="web-learning-daily-budget"
            type="number"
            inputMode="decimal"
            min={MIN_DAILY_BUDGET_YUAN}
            max={MAX_DAILY_BUDGET_YUAN}
            step={0.5}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => { if (Number(draft) !== saved) save(draft); }}
            onKeyDown={(event) => { if (event.key === 'Enter') save(draft); }}
            className="w-24 rounded-sm border border-border bg-background/60 px-3 py-1.5 text-xs text-foreground"
          />
          {QUICK_AMOUNTS.map((amount) => (
            <button
              key={amount}
              type="button"
              onClick={() => save(amount)}
              className={`rounded-full border px-2.5 py-1 text-2xs font-semibold ${saved === amount ? 'border-primary bg-primary text-white' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'}`}
            >
              ¥{amount}
            </button>
          ))}
        </div>
        <p className="text-2xs leading-5 text-muted-foreground">
          默认 ¥{DEFAULT_DAILY_BUDGET_YUAN}，可以设 ¥{MIN_DAILY_BUDGET_YUAN}～¥{MAX_DAILY_BUDGET_YUAN}。学一次大约 ¥0.1～0.2（看视频会多一点）。今天已经花了 ¥{spent.toFixed(2)}，还剩 ¥{Math.max(0, saved - spent).toFixed(2)}。
        </p>
        {feedback ? <p className="text-2xs font-semibold text-primary">{feedback}</p> : null}
      </div>

      <p className="text-2xs leading-5 text-muted-foreground">
        想让某个角色不去上网学习：在插件市场的“上网学习”里按角色关掉。上网日记在首页右边“快捷操作”下面。
      </p>
    </section>
  );
}
