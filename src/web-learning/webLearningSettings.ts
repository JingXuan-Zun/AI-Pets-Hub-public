// The user's settings for the 上网学习 plugin (2026-11-21: the daily cost limit is the user's
// choice; ¥3 a day for all characters together is only the default).

export interface WebLearningSettings {
  /** Daily cost limit for all characters together, in yuan. */
  dailyBudgetYuan: number;
}

export const DEFAULT_DAILY_BUDGET_YUAN = 3;
export const MIN_DAILY_BUDGET_YUAN = 0.5;
export const MAX_DAILY_BUDGET_YUAN = 50;

export const DEFAULT_WEB_LEARNING_SETTINGS: WebLearningSettings = { dailyBudgetYuan: DEFAULT_DAILY_BUDGET_YUAN };

/** Any number the user typed, kept within 0.5–50 and rounded to jiao (0.1). */
export function clampDailyBudget(value: unknown) {
  const number = typeof value === 'string' ? Number(value.trim()) : Number(value);
  if (!Number.isFinite(number)) return DEFAULT_DAILY_BUDGET_YUAN;
  return Math.round(Math.min(MAX_DAILY_BUDGET_YUAN, Math.max(MIN_DAILY_BUDGET_YUAN, number)) * 10) / 10;
}

export function normalizeWebLearningSettings(value: unknown): WebLearningSettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return { dailyBudgetYuan: raw.dailyBudgetYuan === undefined ? DEFAULT_DAILY_BUDGET_YUAN : clampDailyBudget(raw.dailyBudgetYuan) };
}

/** The limit in effect for this config (older configs without the setting: the default). */
export function dailyBudgetOf(settings: { webLearning?: Partial<WebLearningSettings> } | null | undefined) {
  return normalizeWebLearningSettings(settings?.webLearning).dailyBudgetYuan;
}
