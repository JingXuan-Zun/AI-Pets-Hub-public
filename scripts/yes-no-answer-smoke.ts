// Audit 12-01 item 1: one yes / no for every question she asks (confirmation card, screen watch,
// web learning): the same words first, then the model.
import assert from 'node:assert/strict';
import { quickYesNo } from '../src/components/chat/yesNoAnswer';
import { isScreenWatchAcceptance } from '../src/life-companion/screen-watch/screenWatchRefusal';
import { classifyLearningAnswer } from '../src/web-learning/webLearningRules';
import { resolveAgentApprovalDecisionFromText } from '../src/components/chat/runController/approvalDecisionText';

// The same words mean the same everywhere now.
for (const text of ['好', '好嘞', '可以', '可以的', '去吧', '你看吧', '当然可以！', 'OK', '嗯嗯', '行啊']) {
  assert.equal(quickYesNo(text), 'yes', text);
  assert.equal(isScreenWatchAcceptance(text), true, `screen watch: ${text}`);
  assert.equal(classifyLearningAnswer(text), 'yes', `web learning: ${text}`);
  assert.equal(resolveAgentApprovalDecisionFromText(text), 'approve', `card: ${text}`);
}
for (const text of ['不要', '不用了', '算了', '别去', '下次吧', '改天', '没空', '不看']) {
  assert.equal(quickYesNo(text), 'no', text);
  assert.equal(classifyLearningAnswer(text), 'no', `web learning: ${text}`);
  assert.equal(resolveAgentApprovalDecisionFromText(text), 'deny', `card: ${text}`);
}
// "Yes for today" only where the question offers it.
assert.equal(quickYesNo('今天都好'), 'yes-day');
assert.equal(quickYesNo('今天都好', { allowDay: false }), 'yes');
// Not an answer: left to the model (or ordinary chat).
for (const text of ['好累啊', '可以帮我写个代码吗', '你今天吃饭了吗还有那个视频']) assert.equal(quickYesNo(text), null, text);

console.log('yes / no answer smoke ok');
