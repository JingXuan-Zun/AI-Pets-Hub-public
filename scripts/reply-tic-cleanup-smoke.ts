import assert from 'node:assert/strict';
import { cleanReplyTics, splitReplySentences, ticKey } from '../src/components/chat/replyTicCleanup';

const copy = '今天也要好好照顾自己哦，别太累了。';
const earlier = [`早呀。${copy}`, '外面风好大。', `（歪头）${copy}要记得喝水！`];

// Sentences keep their punctuation and asides.
assert.deepEqual(splitReplySentences('（笑）好呀！那我们去吧～（拉住你的手）走吧。'), ['（笑）好呀！', '那我们去吧～（拉住你的手）走吧。']);
assert.equal(ticKey('（笑）好呀！～'), '好呀');

// A sentence already said word for word in 2 earlier replies is dropped; the rest stays as is.
const r1 = cleanReplyTics(`（抱住你）辛苦啦，我给你泡了杯热茶。${copy}`, { earlierReplies: earlier, persona: '' });
assert.equal(r1.text, '（抱住你）辛苦啦，我给你泡了杯热茶。');
assert.equal(r1.repeatDropped, 1);

// Only once before → kept. Her persona's own line → kept even if repeated.
assert.equal(cleanReplyTics(`辛苦啦，我给你泡了杯热茶呢。${copy}`, { earlierReplies: earlier.slice(0, 2), persona: '' }).repeatDropped, 0);
assert.equal(cleanReplyTics(`辛苦啦，我给你泡了杯热茶呢。${copy}`, { earlierReplies: earlier, persona: `她常说：“${copy}”` }).repeatDropped, 0);

// Short sentences (greetings, 好呀) are never touched.
assert.equal(cleanReplyTics('早呀。今天想吃点什么呢', { earlierReplies: ['早呀。', '早呀。', '早呀。'], persona: '' }).text, '早呀。今天想吃点什么呢');

// The whole reply is a copy → left as it was (never empty).
assert.equal(cleanReplyTics(copy, { earlierReplies: earlier, persona: '' }).text, copy);

// At most half the sentences go.
const many = cleanReplyTics(`${copy}我刚刚在窗边看了好久的雨呢。外面风好大好大好大啊。`, { earlierReplies: [...earlier, '外面风好大好大好大啊。', '外面风好大好大好大啊。'], persona: '' });
assert.equal(many.repeatDropped, 1, 'three sentences, two copies: only one goes');

// Pledges: only when the whole clause is just that.
const p = cleanReplyTics('这句我收下了。那明天早上我叫你起床哦。', { earlierReplies: [], persona: '' });
assert.equal(p.text, '那明天早上我叫你起床哦。');
assert.equal(p.pledgeDropped, 1);
assert.equal(cleanReplyTics('你送的花我收下了，好开心！', { earlierReplies: [], persona: '' }).pledgeDropped, 0, 'a real thing she receives stays');
console.log('reply tic cleanup smoke ok');
