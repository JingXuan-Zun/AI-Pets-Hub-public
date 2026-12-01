import type { PetConfig } from '../../types';
import { resolveAgentApprovalDecisionFromText } from './runController/approvalDecisionText';
import { judgeApprovalAnswerWithModel } from './voiceApproval';

// One way to understand the user's yes / no to a question she asked (audit 12-01, item 1): the
// confirmation card, "can I watch your screen?", "shall I go and learn about …?" each had their
// own word list, and only the card asked the model when the words did not decide — so "好嘞",
// "冲", "可以，不过早点回来跟我说" meant yes in one place and nothing in another. Now: the same
// word list first (instant), then the model; for every question and every channel (typed, said,
// from WeChat / QQ — phone messages come into the chat too).

export type YesNo = 'yes' | 'no' | 'yes-day';

/** Longer than this is someone talking about something else, not answering the question. */
const MAX_ANSWER_CHARS = 60;

/** The shared words only (instant, no model). */
export function quickYesNo(text: string, options: { allowDay?: boolean } = {}): YesNo | null {
  const decision = resolveAgentApprovalDecisionFromText(text);
  if (decision === 'deny') return 'no';
  if (decision === 'approve-day') return options.allowDay === false ? 'yes' : 'yes-day';
  if (decision === 'approve') return 'yes';
  return null;
}

/** The shared words, then the model; null when the reply is not an answer to the question. */
export async function understandYesNo(question: string, text: string, settings: PetConfig['settings'], options: { allowDay?: boolean } = {}): Promise<YesNo | null> {
  const quick = quickYesNo(text, options);
  if (quick) return quick;
  const answer = text.trim();
  if (!answer || answer.length > MAX_ANSWER_CHARS) return null;
  try {
    const decision = await judgeApprovalAnswerWithModel(settings)(question, answer);
    if (decision === 'deny') return 'no';
    if (decision === 'approve' || decision === 'approve-day') return 'yes';
    return null;
  } catch {
    return null;
  }
}
