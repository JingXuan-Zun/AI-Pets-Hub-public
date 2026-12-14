// Memory provenance (12-08, outside review): every new memory says where it came from; trust is
// capped by the source; the model's word can only lower it; the user's own word lifts the cap.
import assert from 'node:assert/strict';
import { describeMemorySourceForRecall, memorySourceLabel, resolveMemorySource } from '../src/neural-memory/memorySource';
import { parseNeuralMemoryJudgement, type NeuralMemoryJudgementInput } from '../src/neural-memory/neuralMemoryProposalJudge';
import { normalizeNeuralMemoryProposals } from '../src/neural-memory/neuralMemoryProposalTypes';
import { withMemoryEvent, withMemorySource } from '../src/neural-memory/memoryLedger';
import { lifecycleReasons, memoryStatus, recallWeight } from '../src/neural-memory/memoryLifecycle';
import { describeInfluenceSource } from '../src/services/neuralPersonaChatContextAssembly';
import type { ChatMessage } from '../src/types';

const user = { kind: 'user' as const, name: 'user' };
const her = { kind: 'self' as const, name: '小玲' };
const other = { kind: 'character' as const, name: '小雪' };

// The model may lower trust, never raise it.
assert.deepEqual(resolveMemorySource({ basis: 'user', speakers: [user, her] }), { source: 'user' });
assert.deepEqual(resolveMemorySource({ basis: 'user', speakers: [her] }), { source: 'self' }, 'no user line: not the user\'s word');
assert.deepEqual(resolveMemorySource({ basis: 'user', speakers: [other] }), { name: '小雪', source: 'character' });
assert.deepEqual(resolveMemorySource({ basis: 'inferred', speakers: [user] }), { source: 'self' });
assert.deepEqual(resolveMemorySource({ basis: 'character', speakers: [her] }), { source: 'self' }, 'no other character spoke');
assert.deepEqual(resolveMemorySource({ basis: 'external', speakers: [user] }), { source: 'external' });
assert.deepEqual(resolveMemorySource({ basis: undefined, speakers: [her, other] }), { name: '小雪', source: 'character' });

// The judge tells another character's line apart from hers, and keeps the source on the proposal.
const message = (id: string, role: 'user' | 'model', text: string, petId = 'p1', petName = '小玲'): ChatMessage => ({ chatMode: 'single', createdAt: 1, id, petId, petName, role, text } as ChatMessage);
const input: NeuralMemoryJudgementInput = {
  knownMemories: [],
  messages: [message('m0', 'user', '我下周要去杭州出差'), message('m1', 'model', '杭州好呀'), message('m2', 'model', '他好像很怕坐飞机', 'p2', '小雪')],
  roleId: 'p1',
  roleName: '小玲',
};
const parsed = parseNeuralMemoryJudgement(JSON.stringify({ proposals: [
  { basis: 'user', content: '他下周去杭州出差', sourceIndexes: [0], type: 'experience' },
  { basis: 'user', content: '他怕坐飞机', sourceIndexes: [2], type: 'experience' },
  { basis: 'inferred', content: '他最近工作很忙', sourceIndexes: [0, 1], type: 'experience' },
] }), input, { createId: (() => { let n = 0; return () => `x${(n += 1)}`; })(), now: 1 });
assert.deepEqual(parsed.map((proposal) => proposal.origin), [{ kind: 'user' }, { kind: 'character', name: '小雪' }]);
assert.match(parsed[1].sourceExcerpt, /^小雪：/u, 'the other character is named, not taken for her');
const third = parseNeuralMemoryJudgement(JSON.stringify({ proposals: [{ basis: 'inferred', content: '他最近工作很忙', sourceIndexes: [0, 1] }] }), input, { createId: () => 'y', now: 1 });
assert.deepEqual(third[0].origin, { kind: 'self' });

// Kept through a save; junk dropped.
const [kept, plain, junk] = normalizeNeuralMemoryProposals([
  { ...parsed[1] },
  { ...parsed[0], id: 'z1' },
  { ...parsed[0], id: 'z2', origin: { kind: 'rumour' } },
]);
assert.deepEqual(kept.origin, { kind: 'character', name: '小雪' });
assert.deepEqual(plain.origin, { kind: 'user' });
assert.equal(junk.origin, undefined);

// Recall: capped while only 自动记住 let it in; the user's word lifts it.
const now = 10_000_000;
const status = (ledgerEntry: Parameters<typeof memoryStatus>[0]['history']) => memoryStatus({ createdAt: now, history: ledgerEntry, now, text: 'x' });
const auto = (source: 'user' | 'self' | 'character' | 'external', name?: string) => withMemorySource({}, 'n', { by: 'auto', name, source }).n;
assert.deepEqual(lifecycleReasons(status(auto('user'))), []);
assert.deepEqual(lifecycleReasons(status(auto('self'))), ['from-self']);
assert.deepEqual(lifecycleReasons(status(auto('character', '小雪'))), ['from-character:小雪']);
assert.deepEqual(lifecycleReasons(status(auto('external'))), ['from-external']);
assert.ok(recallWeight(status(auto('external'))) < recallWeight(status(auto('self'))));
assert.ok(recallWeight(status(auto('self'))) < recallWeight(status(auto('user'))));
assert.deepEqual(lifecycleReasons(status(withMemorySource({}, 'n', { by: 'user', source: 'self' }).n)), [], 'the user clicked 记住');
const checked = withMemoryEvent(withMemorySource({}, 'n', { by: 'auto', source: 'character', name: '小雪' }), 'n', { at: now - 1, kind: 'checked' });
assert.deepEqual(lifecycleReasons(status(checked.n)), [], 'the user said it is still right');
assert.deepEqual(lifecycleReasons(status(undefined)), [], 'older memories have no source');
// A later rewrite from another source replaces the name.
const rewritten = withMemorySource(withMemorySource({}, 'n', { by: 'auto', name: '小雪', source: 'character' }), 'n', { by: 'auto', source: 'self' }).n;
assert.equal(rewritten.sourceName, undefined);

// What she is told, and what the card shows.
assert.match(describeInfluenceSource(['keyword', 'from-character:小雪']), /这是小雪说的，不是他亲口说的；和他说的不一样时以他为准/u);
assert.match(describeInfluenceSource(['keyword', 'from-self']), /你自己推断的/u);
assert.match(describeInfluenceSource(['keyword', 'from-external']), /搜索、网页或插件/u);
assert.match(describeInfluenceSource(['keyword', 'from-web']), /网上看到的/u);
assert.equal(describeMemorySourceForRecall('user'), '');
assert.deepEqual(['user', 'self', 'external', 'web'].map((source) => memorySourceLabel(source as never)), ['你亲口说的', '她自己推断的', '搜索、网页或插件得来的', '她上网学到的']);
assert.equal(memorySourceLabel('character', '小雪'), '小雪说的');

console.log('memory source smoke passed');
