// Audit 12-01 item 6 (2026-12-03): the query cleanup drops "搜" as a word, not inside a name.
import assert from 'node:assert/strict';
import { buildWebSearchQuery } from '../src/services/geminiWebSearchService';
import { HER_BROWSER_REQUEST } from '../src/agent/conversation/conversationRequestHints';

assert.match(buildWebSearchQuery('搜狗输入法怎么卸载'), /搜狗/u, 'a name keeps its 搜');
assert.doesNotMatch(buildWebSearchQuery('帮我搜一下 Electron 最新版本'), /搜/u, 'the request words are removed');
assert.equal(HER_BROWSER_REQUEST.test('去你那个浏览器里查一下'), true, '那个 in between still means her browser');
assert.equal(HER_BROWSER_REQUEST.test('用你的浏览器查'), true);
assert.equal(HER_BROWSER_REQUEST.test('帮我查下天气'), false);
console.log('web search query cleanup smoke ok');
