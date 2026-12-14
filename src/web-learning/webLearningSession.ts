import { desktopPetShellRuntime } from '../desktopShellRuntime';
import { normalizeOpenAICompatibleUrl, resolveModelRequestParams } from '../modelProviderSettings';
import { requestModelFetch } from '../services/modelTransport';
import type { PetConfig, PetPersonality } from '../types';
import {
  buildSessionInstruction, costOfUsage, estimateCostFromText, PAGE_TEXT_MAX_CHARS, parseLearningResult, readUsage,
  SESSION_MAX_ROUNDS, siteSearchUrl, type LearningPlan, type LearningResult,
} from './webLearningRules';
import { webLearningStore } from './webLearningStore';
import { watchVideo } from './webLearningWatch';

// One learning session: her own browser (the app's controlled browser, its own profile) and the
// chat model with three tools — search, open (read a page), finish. Every model call's cost is
// added to today's total at once; when the ¥3 for today is used up she stops and hands in what
// she has. Runs as a background task (src/agent/background), so she keeps chatting meanwhile.

const MODEL_MAX_TOKENS = 4000; // thinking models count their thinking here (see BACKGROUND_MIN_MAX_TOKENS)
const CALL_TIMEOUT_MS = 90_000;

const TOOLS = [
  { function: { description: '联网搜索，返回标题、链接和片段。', name: 'search', parameters: { properties: { query: { type: 'string' } }, required: ['query'], type: 'object' } }, type: 'function' },
  { function: { description: '在你自己的浏览器里打开网址，读出页面文字。', name: 'open', parameters: { properties: { url: { type: 'string' } }, required: ['url'], type: 'object' } }, type: 'function' },
  { function: { description: '在你自己的浏览器里看一个视频（视频页网址，YouTube 最好）：静音播放，读字幕、看画面，最多两分半。', name: 'watch', parameters: { properties: { url: { type: 'string' } }, required: ['url'], type: 'object' } }, type: 'function' },
  {
    function: {
      description: '结束这次学习，交出结果。',
      name: 'finish',
      parameters: {
        properties: {
          memories: { items: { properties: { content: { type: 'string' }, disputed: { type: 'boolean' }, url: { type: 'string' }, why: { type: 'string' } }, type: 'object' }, type: 'array' },
          pages: { items: { properties: { title: { type: 'string' }, url: { type: 'string' } }, type: 'object' }, type: 'array' },
          shares: { items: { properties: { title: { type: 'string' }, url: { type: 'string' }, why: { type: 'string' } }, type: 'object' }, type: 'array' },
          summary: { type: 'string' },
        },
        required: ['summary'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

interface ToolCall { function?: { arguments?: string; name?: string }; id?: string }

/** Chrome's own error page (site down, blocked, timed out): the page itself did not load. */
export function isLoadFailure(text: string) {
  return /^打不开|ERR_[A-Z_]+|无法访问此网站|This site can.t be reached|页面没有读到文字/u.test(text.trim()) || /ERR_[A-Z_]{4,}/u.test(text);
}

async function callModel(settings: PetConfig['settings'], messages: unknown[], signal: AbortSignal) {
  const response = await requestModelFetch(normalizeOpenAICompatibleUrl(settings.customApiUrl), {
    body: JSON.stringify({ ...resolveModelRequestParams(settings), max_tokens: MODEL_MAX_TOKENS, messages, model: settings.customModelName.trim(), stream: false, tools: TOOLS }),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    method: 'POST',
    signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]),
  }, settings.customApiKey);
  if (!response.ok) throw new Error(`模型请求失败（${response.status}）`);
  const body = await response.json() as { choices?: Array<{ message?: { content?: unknown; tool_calls?: ToolCall[] } }>; usage?: unknown };
  const message = body.choices?.[0]?.message ?? {};
  const usage = readUsage(body.usage);
  const cost = usage.promptTokens || usage.completionTokens
    ? costOfUsage(usage)
    : estimateCostFromText(JSON.stringify(messages).length, JSON.stringify(message).length);
  webLearningStore.addSpend(cost);
  return { cost, message };
}

/** The video links on the page she is on (search pages lose them when read as text). */
async function videoLinks(settings: PetConfig['settings']) {
  const result = await desktopPetShellRuntime.controlBrowser({ action: 'video_links', settings }) as { links?: Array<{ title: string; url: string }> } | null;
  const links = Array.isArray(result?.links) ? result.links : [];
  return links.length ? `\n\n页面上的视频链接（想看哪个就用 watch）：\n${links.map((link) => `- ${link.title}：${link.url}`).join('\n')}` : '';
}

async function readPage(settings: PetConfig['settings'], url: string) {
  // She goes because the user said yes: her browser comes back even if it was closed by hand.
  const opened = await desktopPetShellRuntime.controlBrowser({ action: 'open_url', forceOpen: true, settings, url }) as { error?: string; ok?: boolean } | null;
  if (opened && opened.ok === false) return `打不开：${opened.error ?? '未知原因'}`;
  const page = await desktopPetShellRuntime.controlBrowser({ action: 'read_page', settings }) as { error?: string; page?: { title?: string; url?: string }; text?: string } | null;
  const text = (page?.text ?? '').trim();
  if (!text) return `页面没有读到文字${page?.error ? `：${page.error}` : ''}。`;
  const title = page?.page?.title ? `标题：${page.page.title}\n` : '';
  const links = await videoLinks(settings).catch(() => '');
  return `${title}${text.length > PAGE_TEXT_MAX_CHARS ? `${text.slice(0, PAGE_TEXT_MAX_CHARS)}\n（后面省略了）` : text}${links}`;
}

export async function search(config: PetConfig, personality: PetPersonality, query: string) {
  const { buildExternalWebSearchInstruction } = await import('../services/geminiService');
  const text = await buildExternalWebSearchInstruction(query, personality, config.settings, 'allow', 'tool');
  return text.trim() ? text.slice(0, PAGE_TEXT_MAX_CHARS) : '联网搜索没有结果（或没有开启），用 open 打开网站的搜索页试试。';
}

function parseArgs(call: ToolCall) {
  try { return JSON.parse(call.function?.arguments || '{}') as Record<string, unknown>; } catch { return {}; }
}

export interface LearningSessionOutcome {
  cost: number;
  result: LearningResult;
  status: 'done' | 'stopped' | 'failed';
  /** Why it stopped early, in plain words. */
  note: string;
}

export function canLearnWith(config: PetConfig) {
  const settings = config.settings;
  return settings.llmProvider === 'openai' && Boolean(settings.customApiUrl.trim()) && Boolean(settings.customModelName.trim());
}

export async function runLearningSession(options: {
  config: () => PetConfig;
  personality: PetPersonality;
  plan: LearningPlan;
  report?: (note: string) => void;
  signal: AbortSignal;
}): Promise<LearningSessionOutcome> {
  const config = options.config();
  const empty: LearningResult = { memories: [], pages: [], shares: [], summary: '' };
  if (!canLearnWith(config)) return { cost: 0, note: '上网学习要用 OpenAI 兼容接口的聊天模型', result: empty, status: 'failed' };
  const settings = config.settings;
  let cost = 0;
  const startUrl = siteSearchUrl(options.plan.site, options.plan.query);
  options.report?.(startUrl ? `打开${options.plan.site}` : '先搜一下');
  let start = startUrl ? await readPage(settings, startUrl).catch((error) => `打不开：${String(error)}`) : await search(config, options.personality, options.plan.query);
  if (startUrl && isLoadFailure(start)) {
    // The site itself does not load here: remember it (later plans avoid it) and start from a search instead.
    webLearningStore.markUnreachable(options.plan.site);
    options.report?.(`${options.plan.site}打不开，改成搜索`);
    start = `${options.plan.site}这台电脑打不开。下面是联网搜索“${options.plan.query}”的结果，从这里找；想看视频就去 YouTube（watch）：
${await search(config, options.personality, `${options.plan.query} ${options.plan.site === 'YouTube' ? '' : 'YouTube'}`.trim())}`;
  }
  const pagesRead: Array<{ title: string; url: string }> = startUrl ? [{ title: `${options.plan.site}搜索：${options.plan.query}`, url: startUrl }] : [];
  const messages: unknown[] = [
    { content: buildSessionInstruction({ budgetYuan: webLearningStore.leftToday(), name: options.personality.name, persona: options.personality.systemInstruction ?? '', plan: options.plan }), role: 'system' },
    { content: `开始吧。${startUrl ? `${options.plan.site}的搜索页（${startUrl}）读出来是：` : `搜索“${options.plan.query}”的结果：`}\n${start}`, role: 'user' },
  ];
  for (let round = 1; round <= SESSION_MAX_ROUNDS; round += 1) {
    if (options.signal.aborted) return { cost, note: '中途停了', result: { ...empty, pages: pagesRead }, status: 'stopped' };
    if (webLearningStore.leftToday() <= 0) {
      messages.push({ content: '今天的学习额度用完了，现在就 finish，把已经看到的交上来。', role: 'user' });
    }
    let reply;
    try {
      reply = await callModel(settings, messages, options.signal);
    } catch (error) {
      if (options.signal.aborted) return { cost, note: '中途停了', result: { ...empty, pages: pagesRead }, status: 'stopped' };
      return { cost, note: error instanceof Error ? error.message : String(error), result: { ...empty, pages: pagesRead }, status: 'failed' };
    }
    cost += reply.cost;
    const calls = reply.message.tool_calls ?? [];
    const finish = calls.find((call) => call.function?.name === 'finish');
    if (finish) {
      const result = parseLearningResult(parseArgs(finish));
      return { cost, note: '', result: { ...result, pages: result.pages.length ? result.pages : pagesRead }, status: 'done' };
    }
    if (!calls.length) {
      // Answered in plain text: take it as the summary.
      const summary = typeof reply.message.content === 'string' ? reply.message.content.trim().slice(0, 300) : '';
      return { cost, note: '', result: { ...empty, pages: pagesRead, summary }, status: 'done' };
    }
    messages.push({ content: reply.message.content ?? null, role: 'assistant', tool_calls: calls });
    for (const call of calls) {
      const args = parseArgs(call);
      let content: string;
      if (call.function?.name === 'search') {
        const query = String(args.query ?? '').trim();
        options.report?.(`搜：${query}`);
        content = query ? await search(config, options.personality, query).catch((error) => `搜索失败：${String(error)}`) : '需要 query。';
      } else if (call.function?.name === 'open') {
        const url = String(args.url ?? '').trim();
        if (!/^https?:\/\//iu.test(url)) content = '需要 http:// 或 https:// 开头的网址。';
        else {
          options.report?.(`看：${url}`);
          content = await readPage(settings, url).catch((error) => `打不开：${String(error)}`);
          const title = /^标题：(.+)$/mu.exec(content)?.[1] ?? url;
          pagesRead.push({ title: title.slice(0, 80), url });
        }
      } else if (call.function?.name === 'watch') {
        const url = String(args.url ?? '').trim();
        if (!/^https?:\/\//iu.test(url)) content = '需要 http:// 或 https:// 开头的视频网址。';
        else {
          options.report?.(`看视频：${url}`);
          content = await watchVideo({ config: options.config, report: options.report, signal: options.signal, url }).catch((error) => `没看成：${String(error)}`);
          const title = /^视频《(.+?)》/u.exec(content)?.[1] ?? url;
          pagesRead.push({ title: `视频：${title}`.slice(0, 80), url });
        }
      } else {
        content = `没有这个工具：${call.function?.name ?? ''}`;
      }
      messages.push({ content, role: 'tool', tool_call_id: call.id });
    }
    if (round === SESSION_MAX_ROUNDS - 1) messages.push({ content: '差不多了，下一步就 finish。', role: 'user' });
  }
  return { cost, note: '读的页面太多，停下了', result: { ...empty, pages: pagesRead }, status: 'stopped' };
}
