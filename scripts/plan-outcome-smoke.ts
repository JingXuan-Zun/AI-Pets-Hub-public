// 12-01 memory lifecycle step 5: the ending of a past plan rewrites that plan.
import assert from 'node:assert/strict';
import type { CharacterCognition } from '../src/character-cognition/characterCognitionTypes';
import { markMemoryConflicts } from '../src/neural-memory/memoryConflictProposal';
import { withoutFollowUpConcern } from '../src/neural-memory/memoryFollowUp';
import { normalizeNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalTypes';
import { findPlanForOutcome } from '../src/neural-memory/planOutcome';

const DAY = 86_400_000;
const now = new Date(2026, 11, 3, 20).getTime();
const noted = new Date(2026, 11, 1, 10).getTime(); // "明天" = 12-02, past by 12-03
const memories = [
  { createdAt: noted, nodeId: 'interview', text: '他明天要去体检' },
  { createdAt: noted, nodeId: 'dinner', text: '他明天约了朋友吃火锅' },
  { createdAt: now - DAY, nodeId: 'coffee', text: '他爱喝咖啡' },
  { createdAt: now, nodeId: 'exam', text: '他后天要考试' }, // not past yet
];

// Endings find their plan.
assert.equal(findPlanForOutcome('他体检过了，结果都正常', memories, {}, now)?.memory.nodeId, 'interview');
assert.equal(findPlanForOutcome('12月2日去体检了，没过', memories, {}, now)?.memory.nodeId, 'interview');
assert.equal(findPlanForOutcome('火锅吃得很开心，吃完还去唱了歌', memories, {}, now)?.memory.nodeId, 'dinner');
assert.equal(findPlanForOutcome('体检取消了，改到下周三', memories, {}, now)?.memory.nodeId, 'interview', 'moved: still the ending of that plan');
assert.equal(findPlanForOutcome('12月2日去体检了', memories, {}, now)?.day, '12月2日');

// Not endings / not past plans.
assert.equal(findPlanForOutcome('他下周要去体检', memories, {}, now), null, 'a new plan is not an ending');
assert.equal(findPlanForOutcome('他喜欢问体检医生问题', memories, {}, now), null, 'nothing finished');
assert.equal(findPlanForOutcome('考试考完了', memories, {}, now), null, 'that plan is not past yet');
assert.equal(findPlanForOutcome('他今天喝了咖啡', memories, {}, now), null, 'coffee is no plan');

// The one she asked about wins when two could match.
const twoInterviews = [...memories, { createdAt: noted, nodeId: 'interview2', text: '他明天还要去复试体检' }];
assert.equal(findPlanForOutcome('体检过了', twoInterviews, { interview2: { events: [{ at: now - DAY, kind: 'follow-up' }], mentions: 0 } }, now)?.memory.nodeId, 'interview2');

// The proposal becomes "rewrite the plan into its ending" and keeps that through normalization.
const proposal = { content: '他12月2日去体检了，结果都正常', id: 'p1', roleId: 'pet-1', scope: 'private', sourceExcerpt: '', sourceMessageIds: [], type: 'fact' } as never;
const [marked] = markMemoryConflicts([proposal], memories, { ledger: {}, now });
assert.equal(marked.replacesNodeId, 'interview');
assert.equal(marked.outcomeOfPlanDay, '12月2日');
assert.match(marked.reason ?? '', /安排.*结果/u);
const [kept] = normalizeNeuralMemoryProposals([{ ...marked, createdAt: now, status: 'pending' }]);
assert.equal(kept?.outcomeOfPlanDay, '12月2日', 'normalization keeps it');
assert.equal(markMemoryConflicts([proposal], memories)[0].replacesNodeId, undefined, 'no plan info: unchanged');

// Once the ending is known she stops wanting to ask.
const cognition = { concerns: [{ about: 'user', charge: 60, chargedAt: now, createdAt: now, id: 'followup:interview', keywords: [], text: '' }], roleId: 'pet-1', updatedAt: 0 } as unknown as CharacterCognition;
assert.equal(withoutFollowUpConcern(cognition, 'interview', now).concerns.length, 0);
assert.equal(withoutFollowUpConcern(cognition, 'other', now), cognition);

console.log('plan outcome smoke ok');
