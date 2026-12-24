import type { PetConfig } from '../types';

// Thinking models think before the first word: 1.7–2.2 s to the first word instead of 0.6–0.85 s
// (measured 2026-12-22, deepseek-flash). Small talk does not need it; a request to do something
// does — without thinking she skipped the tool for 2 of 10 requests. The conversation loop decides
// per round (ConversationToolTurn.quick), this file only knows how to ask the provider.

/** Request settings the user wrote for thinking: theirs win, nothing is added. */
const THINKING_PARAM_KEYS = ['thinking', 'reasoning', 'reasoning_effort', 'enable_thinking'];

/** Endpoint + model pairs that refused the field; not every provider knows it. */
const refused = new Set<string>();

function providerKey(settings: Pick<PetConfig['settings'], 'customApiUrl' | 'customModelName'>) {
  return `${settings.customApiUrl.trim()}|${settings.customModelName.trim()}`;
}

/** Fields that turn thinking off for this request; {} when it should stay as it is. */
export function quickReplyParams(
  quick: boolean | undefined,
  settings: Pick<PetConfig['settings'], 'chatQuickReplyEnabled' | 'customApiUrl' | 'customModelName'>,
  requestParams: Record<string, unknown>,
): Record<string, unknown> {
  if (!quick || settings.chatQuickReplyEnabled === false || refused.has(providerKey(settings))) return {};
  if (THINKING_PARAM_KEYS.some((key) => key in requestParams)) return {};
  return { thinking: { type: 'disabled' } };
}

/**
 * The same for small background decisions (her mood, which movement fits): not the user's "quick
 * replies" switch, which is about talking. Thinking cost them more than the answer, and one that
 * used up its whole budget thinking was paid for and thrown away (12-24).
 */
export function quickBackgroundParams(
  quick: boolean | undefined,
  settings: Pick<PetConfig['settings'], 'customApiUrl' | 'customModelName'>,
  requestParams: Record<string, unknown>,
) {
  return quickReplyParams(quick, { ...settings, chatQuickReplyEnabled: true }, requestParams);
}

/** The provider rejected the request's form (not the key, balance or rate): send it again without the field. */
export function noteQuickReplyRefusal(
  status: number,
  sentParams: Record<string, unknown>,
  settings: Pick<PetConfig['settings'], 'customApiUrl' | 'customModelName'>,
) {
  if (!Object.keys(sentParams).length || (status !== 400 && status !== 422)) return false;
  refused.add(providerKey(settings));
  return true;
}
