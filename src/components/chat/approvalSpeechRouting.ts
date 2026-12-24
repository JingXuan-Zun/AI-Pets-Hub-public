// What to do with speech heard while a confirmation card waits and that is not a yes or no.
// It used to be dropped ("说“好”或“不要”就可以"), so "这个指令是什么作用" worked typed but not
// spoken (12-24, user). Typed words already get a side reply that leaves the card waiting
// (approvalExplain.ts), so speech may take the same way. How much passes depends on who is being
// spoken to: in a live conversation the user talks to her; the wake listener and the short
// answer listener also hear the television, so there only a question about the step counts.

const ABOUT_THE_STEP = /(?:这|那|它|刚才|上面|你(?:要|想|在|准备|打算)|权限|指令|命令|卡片|操作|步骤|执行)/u;
const ASKING = /什么|啥|为什么|为啥|干嘛|干吗|怎么|作用|意思|有用|安全|危险|风险|影响|会不会|是不是|能不能|有没有|要不要|吗|[?？]/u;
const MAX_QUESTION_CHARS = 40;

const lettersOf = (text: string) => text.replace(/[\s\p{P}\p{S}]/gu, '');

/** A question that is clearly about the waiting step ("这个指令是干嘛的", "为什么要这个权限"). */
export function asksAboutWaitingStep(text: string) {
  const said = lettersOf(text);
  return said.length >= 3 && said.length <= MAX_QUESTION_CHARS && ABOUT_THE_STEP.test(text) && ASKING.test(text);
}

/** Whether speech that did not answer the card is worth a side reply. */
export function shouldReplyToSpeechWhileWaiting(text: string, listener: 'conversation' | 'background') {
  if (listener === 'background') return asksAboutWaitingStep(text);
  // A breath or "嗯" is recognised as one letter: nothing to answer.
  return lettersOf(text).length >= 2;
}
