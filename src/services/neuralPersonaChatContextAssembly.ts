import type { NeuralContextContribution } from '../character-graph/neural-persona';
import type { PetPersonality } from '../types';
import { describeMemorySourceForRecall } from '../neural-memory/memorySource';

export const NEURAL_PERSONA_CHAT_INSTRUCTION_VERSION = 'neural-persona-chat-instruction.v5';

/**
 * Where a recalled memory came from, in plain words (2026-12-01, learned from Lingshu: recall
 * should say what is directly relevant and what is only associated or still on her mind, so a
 * warm leftover or a link is not taken as what the user just said).
 */
export function describeInfluenceSource(reasons: string[]) {
  const source = reasons.some((reason) => /keyword|tag|semantic/u.test(reason)) ? '和这句话直接相关'
    : reasons.some((reason) => reason.startsWith('propagated')) ? '由相关的记忆联想到'
      : reasons.includes('warm') ? '刚才聊到过、还记着' : '相关';
  // The memory lifecycle (12-01): a plan whose day is over is past, not still ahead.
  const past = reasons.find((reason) => reason.startsWith('past-plan:'));
  const old = reasons.find((reason) => reason.startsWith('old-update:'));
  const notes = [
    past ? `这是以前的安排（${past.slice('past-plan:'.length)}），那天已经过了，可以问问后来怎么样，别当成还没发生` : '',
    old ? `这是${old.slice('old-update:'.length)}记的近况，之后没再提过，可能已经变了，合适时可以顺口问问，别当成一定还是这样` : '',
    reasons.includes('contested') ? '用户最近说的和这条不一样（还没确认改），别把这条说得太肯定' : '',
    reasons.includes('shaky-basis') ? '这是你从几段经历里得出的，但那些经历后来有的改了或不太确定了，别把这条说得太肯定' : '',
    reasons.includes('from-web') ? describeMemorySourceForRecall('web') : '',
    reasons.includes('from-self') ? describeMemorySourceForRecall('self') : '',
    reasons.includes('from-external') ? describeMemorySourceForRecall('external') : '',
    (() => { const said = reasons.find((reason) => reason === 'from-character' || reason.startsWith('from-character:')); return said ? describeMemorySourceForRecall('character', said.split(':')[1]) : ''; })(),
  ].filter(Boolean);
  return notes.length ? `${source}；${notes.join('；')}` : source;
}

function finalBoundary(influenceCount: number) {
  return influenceCount > 0
    ? [
      '- 回答前最终检查：语义上兼顾每条适用影响，但不要把倾向扩大成绝对命令。',
      '- 回答前最终检查：不得添加影响中没有提供的事实、感官细节、能力、动作、关系或经历。',
    ]
    : [
      '- 本轮没有额外局部影响，继续完整遵守主体人格进行回答。',
      '- 不得因为没有命中神经节点，就声称角色失去人格、偏好、说话方式或既有设定。',
    ];
}

function formatInfluence(
  influence: NeuralContextContribution['influences'][number],
  index: number,
) {
  return `${index + 1}. ${influence.summary}（${describeInfluenceSource(influence.reason)}）`;
}

/**
 * Topic pages (12-17, neural-memory/topicPages.ts): her own short summary of a topic that came up,
 * next to the single memories. The memories above stay the source; the page only gives the whole picture.
 */
function topicPageLines(pages: NeuralContextContribution['topicPages']) {
  if (!pages?.length) return [];
  return [
    '- 你自己整理过的主题页（帮你看全貌；和上面的单条记忆不一致时，以单条记忆为准；不要提“主题页”这个词）：',
    ...pages.map((page) => `【${page.topic}】${page.behind ? '（整理得早，之后又记了新的）' : ''}\n${page.text}`),
  ];
}

export function buildNeuralPersonaChatInstruction(
  roleName: string,
  contribution: NeuralContextContribution,
) {
  const influences = contribution.influences.map(formatInfluence);
  return [
    '神经人格局部影响（低于 Persona Anchor）：',
    `- 当前角色：${roleName.trim() || '未命名桌宠'}`,
    '- Persona Anchor（主体人格）始终是最高人格权威；下列节点只能补充本轮局部倾向，不能替换、削弱或改写主体人格。',
    '- 根据下列已通过权限、冲突和预算检查的人格影响，对主体人格进行局部补充。',
    '- 有多条适用影响时，应在语义上自然兼顾每一条，不得只采用第一条。',
    '- “适度、轻微、克制”等强度限定是上限；风格不能压过问题相关性和有效内容。',
    '- 不要根据人格影响补造过去经历、既往习惯、关系、记忆、物理能力、动作或环境变化。',
    '- 不要提到节点、图谱、权重、检索、Trace 或内部系统。',
    '- 每条后面写了它是怎么想起来的：“直接相关”的可以用；“联想到的”“刚才聊到过”的只作背景，不要当成用户这句话说的内容。',
    influences.length ? influences.join('\n') : '- 可用人格影响：无。',
    ...topicPageLines(contribution.topicPages),
    ...(contribution.nothingRecalledForTold
      ? ['- 用户说这件事以前跟你说过，但你的记忆里没有找到。如果这段聊天里也没有，就照实说没听到过、记不得了，可以请用户再说一次；不要顺着猜一个答案。']
      : []),
    ...finalBoundary(influences.length),
  ].join('\n');
}

/** A/B evaluation only: the influences inside the persona prompt. Real chat: resolveChatInputPersonality. */
export function createNeuralPersonaChatPersonality(
  personality: PetPersonality,
  contribution: NeuralContextContribution,
  options: { isolateClassicMemory?: boolean } = {},
): PetPersonality {
  const systemInstruction = [
    personality.systemInstruction.trim(),
    buildNeuralPersonaChatInstruction(personality.name, contribution),
  ].filter(Boolean).join('\n\n');
  // Only A/B evaluation isolates classic memory so the neural arm is measured on its own;
  // real chat keeps the knowledge base and memories alongside the neural influences.
  return options.isolateClassicMemory
    ? { ...personality, chatHistoryMemory: '', knowledgeBase: '', memoryState: undefined, systemInstruction, userMemory: '' }
    : { ...personality, systemInstruction };
}

/**
 * What she recalls for this message travels next to the persona, not inside it (2026-12-22): the
 * persona prompt appears three times ahead of the chat history, so a recall that changes every
 * message made the provider re-read everything after it (cache hits 95% → 57%, at full price).
 */
export function resolveChatInputPersonality(
  personality: PetPersonality,
  contribution?: NeuralContextContribution | null,
) {
  return contribution
    ? { ...personality, recallNote: buildNeuralPersonaChatInstruction(personality.name, contribution) }
    : personality;
}
