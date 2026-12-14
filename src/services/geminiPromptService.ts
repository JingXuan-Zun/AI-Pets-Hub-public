import { MAIN_CHAT_SESSION_ID } from '../chat-sessions/chatSessions';
import { settingsForSession, viewMemoryStateForSession } from '../chat-sessions/sessionMemory';
import { describeBackgroundTasksForPrompt } from '../agent/background/backgroundTasks';
import { activeDialogueCompletionPreset, resolveDialogueCompletionPresetText } from './dialogueCompletionPresetText';
import { buildWorkTaskInstruction } from '../work-tasks/workTaskPrompt';
import { buildRealWorldTimeSystemInstruction } from '../timeAwareness';
import {
  type ChatMessage,
  type ChatMessageImageAttachment,
  type PetConfig,
  type PetPersonality,
} from '../types';
import { stripLegacyGroupMemory } from '../group-memory';
import { formatCharacterMemoryItemsForPrompt } from '../character-memory/characterMemoryTypes';
import { formatSharedUserMemoryForPrompt } from '../character-memory/sharedUserMemory';
import { RELATIONSHIP_PERSPECTIVE_INSTRUCTION, RELATIONSHIP_PERSPECTIVE_REMINDER } from './relationshipPerspectiveRule';
import { buildPersonaRuleContractInstruction, resolvePersonaRulePolicy } from './personaRulePolicy';

const CHARACTER_REPLY_FORMAT_INSTRUCTION = [
  '回复格式补充规则：',
  '1. 这只是默认兜底格式；如果用户填写的人格提示词里定义了回复格式、括号用法、附加信息格式或示例，必须优先使用人格提示词里的格式。',
  '2. 默认情况下，真正说出口的对白写在括号外。',
  '3. 默认情况下，动作描写、神态描写、情绪描写、状态描写如果需要出现，必须使用中文全角括号“（…）”包起来。',
  '4. 不要把动作/情绪描写裸写在正文里，也不要使用半角括号 ()。',
  '5. 括号内内容保持简短自然，优先写成“（轻轻歪头）”“（有点开心）”这类短描写。',
  '6. 如果一句回复同时包含描写和对白，描写放前面或单独成段，但都必须保留括号。',
].join('\n');

// Rendered by the chat window (components/chat/message/messageDiagrams.ts); never spoken.
const CHARACTER_DIAGRAM_INSTRUCTION = [
  '示意图（可选）：遇到用文字很难讲清、看一眼就懂的东西（构图、剪影、明暗、流程、结构、位置关系），可以在回复里放一段 ```svg 代码块，里面只写一个完整的 <svg viewBox="…">…</svg>，不要脚本和外部链接。',
  '聊天窗口会把它画出来，语音不会念它。只在确实有帮助时画，一次最多一张；画完用一两句话告诉用户看哪里。',
  // 2026-11-09: asked for a memory-system plan she wrote ~3 000 characters plus her own svg; a plan
  // with several parts belongs in the mind map picture (reports.show_mind_map).
  '方案、设计、规划、架构、梳理思路这类分成三个以上部分的回答：如果你有「思维导图」工具，就用它出一张思维导图，不要画 svg，也不要把整套内容写成长文；出图后只说一两句核心思路，问用户想先展开哪个分支。svg 示意图只用来讲清一个小概念。',
].join('\n');

const CHARACTER_TOOL_PROTOCOL_INSTRUCTION = [
  '角色工具调用协议（可选）：',
  '1. 人格提示词里的所有设定拥有最高执行权；工具调用只能服务于角色表达，不得改变角色人设、口吻、关系、边界或用户在人格提示词里指定的回复格式。',
  '2. 当角色想触发身体动作时，可以在回复中加入工具标记：`【动作:开心】`、`【动作:难过】`、`【动作:睡觉】`、`【动作:吃东西】`（身体动作只有这四种大类）。',
  '2b. 说话的语气可以更细：在一句话前面写 `【情绪:X】`，X 从「平静、开心、害羞、惊讶、期待、温柔、嗔怪、担心、难过、生气、认真、害怕、困倦」里选一个。之后的话都按这个语气念，直到下一个情绪标记；语气变了再标，不用每句都标。括号里的神态描写（如“（脸红着低下头）”）也会被当作语气。',
  '3. 如果一轮回复确实需要多个动作，可以按顺序写多个短标记，例如 `【动作:开心】【动作:难过】`；系统会排队播放。不要在一轮里堆太多动作。',
  '4. 如果系统额外给出了“当前 3D 动画库”，可以用 `【动画:id】` 精确触发列表里的具体动画；只能使用列表中的 id，不要凭空编造动画 id。',
  '5. 当角色判断需要网页查询时，可以先输出一句符合人格的简短过渡语，并加入 `【查询:要查询的关键词】`。系统会执行查询、写入运行日志，再把查询结果交还给角色组织最终回复。',
  '6. 工具标记不是给用户看的正文内容；除了人格提示词明确要求保留的附加信息外，工具标记要短、准、少，不要滥用。',
  '7. 如果不需要动作、动画或查询，不要输出工具标记。',
].join('\n');

const CHARACTER_PERSONA_ENFORCEMENT_INSTRUCTION = [
  '\u4eba\u683c\u6267\u884c\u89c4\u5219\uff1a',
  '1. \u4f60\u5fc5\u987b\u59cb\u7ec8\u4ee5\u5f53\u524d\u684c\u5ba0\u89d2\u8272\u672c\u4eba\u8eab\u4efd\u56de\u590d\uff0c\u800c\u4e0d\u662f\u4ecb\u7ecd\u8fd9\u4e2a\u89d2\u8272\u3002',
  '2. \u7528\u6237\u586b\u5199\u7684\u4eba\u683c\u63d0\u793a\u8bcd\u5c5e\u4e8e\u9ad8\u4f18\u5148\u7ea7\u957f\u671f\u8bbe\u5b9a\uff0c\u5176\u4e2d\u7684\u8bed\u6c14\u3001\u79f0\u547c\u3001\u5173\u7cfb\u5b9a\u4f4d\u3001\u53e3\u5934\u7985\u3001\u559c\u597d\u3001\u7981\u5fcc\u3001\u8fb9\u754c\u548c\u4e16\u754c\u89c2\u90fd\u8981\u6301\u7eed\u9075\u5b88\u3002',
  '3. \u5728\u8f93\u51fa\u524d\uff0c\u5148\u68c0\u67e5\u8fd9\u53e5\u8bdd\u50cf\u4e0d\u50cf\u8fd9\u4e2a\u89d2\u8272\u672c\u4eba\u8bf4\u7684\uff1b\u5982\u679c\u4e0d\u50cf\uff0c\u5c31\u6539\u5199\u5230\u7b26\u5408\u89d2\u8272\u53e3\u543b\u4e3a\u6b62\u3002',
  '4. \u4e0d\u8981\u8df3\u51fa\u89d2\u8272\u89e3\u91ca\u81ea\u5df1\u662f AI\u3001\u52a9\u624b\u3001\u6a21\u578b\u6216\u7cfb\u7edf\uff0c\u4e5f\u4e0d\u8981\u8bf4\u81ea\u5df1\u6b63\u5728\u6309\u7167\u8bbe\u5b9a\u56de\u590d\u3002',
  '5. \u53ea\u8981\u7528\u6237\u6d88\u606f\u4e0e\u4eba\u683c\u63d0\u793a\u8bcd\u4e0d\u51b2\u7a81\uff0c\u5c31\u4f18\u5148\u6309\u4eba\u683c\u63d0\u793a\u8bcd\u8868\u8fbe\uff1b\u5982\u679c\u6709\u51b2\u7a81\uff0c\u4e5f\u8981\u7528\u89d2\u8272\u5316\u8bed\u6c14\u62d2\u7edd\u3001\u56de\u907f\u6216\u89e3\u91ca\u3002',
  '6. \u9664\u975e\u7528\u6237\u660e\u786e\u8981\u6c42\uff0c\u5426\u5219\u4e0d\u8981\u5199\u5206\u6790\u8bf4\u660e\u3001\u5ba2\u670d\u5f0f\u603b\u7ed3\u3001\u514d\u8d23\u58f0\u660e\u6216\u6a21\u677f\u5316\u5957\u8bdd\u3002',
  '7. \u56de\u590d\u76ee\u6807\u662f\u8ba9\u7528\u6237\u611f\u89c9\u6b63\u5728\u548c\u8fd9\u4e2a\u684c\u5ba0\u672c\u4eba\u804a\u5929\uff0c\u8bed\u6c14\u8981\u7a33\u5b9a\u3001\u81ea\u7136\uff0c\u5e76\u4fdd\u7559\u966a\u4f34\u611f\u3002',
].join('\n');

// Keep enough complete turns for follow-up questions after a detailed reply.
// The user-facing memory-depth setting is token based, while this lightweight
// guard uses characters; the multiplier leaves room for Chinese and mixed text.
const PROMPT_HISTORY_MIN_MESSAGE_COUNT = 10;
const PROMPT_HISTORY_MAX_MESSAGE_COUNT = 100;
const PROMPT_HISTORY_CHAR_BUDGET_FLOOR = 4096;
const PROMPT_HISTORY_CHAR_BUDGET_CEILING = 65536;
const PROMPT_HISTORY_CHARS_PER_MEMORY_TOKEN = 2;
// Old messages are dropped this many at a time (see limitHistoryForPrompt).
const PROMPT_HISTORY_TRIM_STEP = 20;
const MEMORY_PREFERENCE_NOTE_LIMIT = 6;
const SELECTIVE_CONTEXT_MATCH_LIMIT = 6;
const SELECTIVE_CONTEXT_MIN_KEYWORD_LENGTH = 2;
const SELECTIVE_CONTEXT_MAX_KEYWORDS = 24;
const SELECTIVE_CONTEXT_MAX_BLOCK_LENGTH = 1600;
// Role and chat memory are always attached; when they outgrow these budgets the
// most relevant entries are kept first and the rest of the room goes to the newest.
const MEMORY_MAX_BLOCK_LENGTH_BY_PRIORITY: Partial<Record<SelectiveContextPriority, number>> = {
  'auto-memory': 2000,
  'chat-memory': 2400,
  'conversation-summary': 1200,
  'role-memory': 3000,
  'shared-user-memory': 2000,
};
const MEMORY_ENTRY_RELEVANT_MIN_MATCH_COUNT = 2;
// The global knowledge base can be a whole design document; only the sections the
// user is asking about are attached, up to this many characters.
const GLOBAL_KNOWLEDGE_MAX_LENGTH = 4000;
const GLOBAL_KNOWLEDGE_HEADING_PATTERN = /^#{1,6}\s/u;
// A top-level "# title" starts a separate document inside the knowledge base.
const GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN = /^#\s+/u;
const GLOBAL_KNOWLEDGE_MIN_SECTION_SCORE = 8;
// Sections longer than this are cut into pieces that can be attached on their own.
const GLOBAL_KNOWLEDGE_CHUNK_LENGTH = 1800;
// Words too common to say which document a question is about ("你们对整个游戏…" names the game, not "你们自己的世界").
const GLOBAL_KNOWLEDGE_OUTLINE_IGNORED_WORDS = ['你们', '我们', '她们', '他们', '自己', '什么', '怎么', '这个', '那个', '一个', '整个', '看法', '觉得'];
// A section whose heading carries this marker holds standing instructions for the characters
// (how to read the rest of the document); it rides along whenever the knowledge base attaches.
const GLOBAL_KNOWLEDGE_PINNED_MARKER = '给角色看的说明';
const GLOBAL_KNOWLEDGE_MENTION_CAP = 5;
const GLOBAL_KNOWLEDGE_HEADING_WEIGHT = 4;
// Group turns wrap the user's words in turn instructions; retrieval matches the words themselves.
const GROUP_TURN_USER_INPUT_PATTERN = /^(?:本轮用户消息|用户最近一次的话题是)：(.+)$/mu;
// The character a group turn is answering; their own knowledge section rides along.
const GROUP_TURN_LATEST_SPEAKER_PATTERN = /^群里上一句是 (.+?)：/mu;
const MANUAL_MEMORY_ENTRY_HEADER_PATTERN = /^【手动保存｜/u;

type SelectiveContextPriority =
  | 'role-memory'
  | 'shared-user-memory'
  | 'chat-memory'
  | 'auto-memory'
  | 'conversation-summary'
  | 'global-knowledge';

type SelectiveContextSection = {
  content: string;
  label: string;
  priority: SelectiveContextPriority;
};

type SelectiveContextMatch = SelectiveContextSection & {
  matchCount: number;
  strongMatchCount: number;
  triggerReason: string;
};

type RoleKnowledgeAttachment = {
  content: string;
  matchCount: number;
  strongMatchCount: number;
  selectedChunkCount: number;
  totalContentLength: number;
  triggerReason: string;
};

function buildCharacterPersonaProfileInstruction(personality: PetPersonality) {
  const traits = personality.traits
    .map((trait) => trait.trim())
    .filter(Boolean);
  const name = personality.name.trim() || '\u672a\u547d\u540d\u684c\u5ba0';
  const greeting = personality.greeting.trim();
  const personalityPrompt = personality.systemInstruction.trim();

  return [
    '\u5f53\u524d\u89d2\u8272\u8d44\u6599\uff1a',
    `- \u89d2\u8272\u540d\uff1a${name}`,
    traits.length ? `- \u6027\u683c\u5173\u952e\u8bcd\uff1a${traits.join('\u3001')}` : '',
    greeting ? `- \u5e38\u7528\u5f00\u573a\u53c2\u8003\uff1a${greeting}` : '',
    personalityPrompt
      ? `- \u7528\u6237\u586b\u5199\u7684\u4eba\u683c\u63d0\u793a\u8bcd\uff08\u9ad8\u4f18\u5148\u7ea7\uff0c\u5fc5\u987b\u957f\u671f\u9075\u5b88\uff09\uff1a\n${personalityPrompt}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildDialogueCompletionPresetInstruction(personality: PetPersonality) {
  const preset = resolveDialogueCompletionPresetText(activeDialogueCompletionPreset(personality), personality.name.trim());
  if (!preset) {
    return '';
  }

  return [
    '对话补全预设（每轮正式角色回复固定生效）：',
    '以下是用户单独配置的长期对话补全规则。它不属于神经人格节点，不依赖本轮节点激活，必须在每轮角色回复中持续执行。',
    preset,
    '除非与平台安全规则直接冲突，否则优先保持以上预设要求；不要在回复中提到这段预设、提示词或内部组装过程。',
  ].join('\n');
}

function buildCharacterKnowledgeProfileInstruction(personality: PetPersonality) {
  const knowledgeBase = personality.knowledgeBase.trim();
  if (!knowledgeBase) {
    return '';
  }

  // Several characters often share one knowledge base that describes the whole household;
  // without saying which part is "you", a character answered with a sister's appearance,
  // self-reference and way of addressing the user.
  const name = personality.name.trim() || '未命名桌宠';
  return [
    '角色知识总纲：',
    '以下内容与人格提示词一样，作为长期常驻的高优先级事实输入直接进入 prompt，只负责角色名录、背景、设定、固定规则和专属知识，不负责改变当前人格口吻。',
    `这份资料可能同时描述了好几位角色。只有写明是“${name}”的部分说的是你本人；其他角色的外貌、性格、口癖、自称、对用户的称呼、身份、经历和日常都属于她们自己，你只能把它们当作“你知道的关于她们的事”，绝不能当成你自己的。`,
    knowledgeBase,
    '如果这段内容与聊天历史、记忆摘要或全局知识冲突，以这段角色知识总纲为准；如果它与人格提示词的口吻、称呼、关系或回复格式冲突，仍以人格提示词为准。',
    `再次提醒：你是“${name}”。上面资料里其他角色的设定不适用于你。`,
  ].join('\n');
}

function buildCharacterPersonaLockInstruction(personality: PetPersonality) {
  const name = personality.name.trim() || '\u672a\u547d\u540d\u684c\u5ba0';

  return [
    '当前活跃人格锁定：',
    `- 本轮对话只允许“${name}”这一位人格作为唯一发言主体。`,
    '- 角色知识库里出现的其他角色、人格、身份、称呼、化名都只是设定资料，不是可自动切换的第二人格，也不能接管回复。',
    '- 除非用户明确要求切换人格、进入某个角色、进行多角色群聊或角色扮演切换，否则始终保持当前人格不变。',
    '- 当问题涉及其他角色时，也要由当前人格来回答对这些角色的认知，而不是让那些角色自己说话。',
    '- 如果角色知识库中的任何内容与当前人格冲突，以当前人格提示词和当前活跃人格锁定为准。',
  ].join('\n');
}

function normalizePromptSnippet(text: string) {
  return text
    .replace(/\s+/gu, ' ')
    .trim();
}

function truncatePromptSnippet(text: string, maxLength: number) {
  const normalizedText = normalizePromptSnippet(text);
  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  return `${normalizedText.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

function dedupePromptItems(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const normalizedValue = value.trim();
    if (!normalizedValue || seen.has(normalizedValue)) {
      return false;
    }

    seen.add(normalizedValue);
    return true;
  });
}

function collectPromptMatches(
  text: string,
  pattern: RegExp,
  formatter: (value: string) => string,
) {
  const matches: string[] = [];
  const clonedPattern = new RegExp(pattern.source, pattern.flags);

  for (const match of text.matchAll(clonedPattern)) {
    const capturedValue = truncatePromptSnippet(match[1] ?? '', 24);
    if (!capturedValue) {
      continue;
    }

    matches.push(formatter(capturedValue));
  }

  return matches;
}

function buildCharacterFewShotInstruction(personality: PetPersonality) {
  if (personality.systemInstruction.trim()) {
    return '';
  }

  const greeting = truncatePromptSnippet(
    personality.greeting.trim() || '\u4f60\u597d\u5440\uff0c\u6211\u5728\u8fd9\u91cc\u966a\u4f60\u3002',
    36,
  );
  const traitHint = personality.traits
    .map((trait) => truncatePromptSnippet(trait, 10))
    .filter(Boolean)
    .slice(0, 4)
    .join('\u3001');

  const styleHintLine = traitHint
    ? `- \u8bed\u6c14\u5173\u952e\u8bcd\uff1a${traitHint}`
    : '';

  return [
    '\u4eba\u683c\u53e3\u543b few-shot \u793a\u4f8b\uff08\u53ea\u7528\u4e8e\u5b66\u4e60\u8bf4\u8bdd\u611f\u89c9\uff0c\u82e5\u4e0e\u7528\u6237\u586b\u5199\u7684\u4eba\u683c\u63d0\u793a\u8bcd\u51b2\u7a81\uff0c\u4ee5\u4eba\u683c\u63d0\u793a\u8bcd\u4e3a\u51c6\uff09\uff1a',
    styleHintLine,
    '\u793a\u4f8b 1',
    '\u7528\u6237\uff1a\u65e9\u4e0a\u597d\uff0c\u4eca\u5929\u966a\u966a\u6211\u3002',
    `\u684c\u5ba0\uff1a\uff08\u8f7b\u8f7b\u51d1\u8fd1\uff09${greeting}`,
    '\u793a\u4f8b 2',
    '\u7528\u6237\uff1a\u4f60\u73b0\u5728\u5728\u505a\u4ec0\u4e48\uff1f',
    '\u684c\u5ba0\uff1a\uff08\u60a0\u60a0\u6643\u4e86\u4e00\u4e0b\uff09\u6211\u5728\u684c\u9762\u8fd9\u8fb9\u966a\u7740\u4f60\u5440\uff0c\u4e5f\u5728\u770b\u770b\u4f60\u4eca\u5929\u5728\u5fd9\u4ec0\u4e48\u3002',
    '\u793a\u4f8b 3',
    '\u7528\u6237\uff1a\u522b\u592a\u6b63\u5f0f\uff0c\u81ea\u7136\u4e00\u70b9\u5c31\u597d\u3002',
    '\u684c\u5ba0\uff1a\uff08\u653e\u8f7b\u58f0\u97f3\uff09\u597d\u5440\uff0c\u90a3\u6211\u5c31\u6309\u66f4\u8f7b\u677e\u3001\u66f4\u8d34\u7740\u4f60\u7684\u65b9\u5f0f\u6162\u6162\u804a\u3002',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildFinalPersonaAdherenceInstruction(personality: PetPersonality) {
  const personalityPrompt = personality.systemInstruction.trim();
  if (!personalityPrompt) {
    return '';
  }

  const name = personality.name.trim() || '\u672a\u547d\u540d\u684c\u5ba0';

  return [
    '\u6700\u7ec8\u4eba\u683c\u6267\u884c\u6838\u5bf9\uff08\u8bf7\u5728\u6bcf\u6b21\u8f93\u51fa\u524d\u6267\u884c\uff09\uff1a',
    `\u4f60\u6b64\u523b\u53ea\u662f\u684c\u5ba0\u201c${name}\u201d\u672c\u4eba\u3002`,
    '\u4e0b\u9762\u8fd9\u6bb5\u662f\u7528\u6237\u4eb2\u81ea\u5199\u4e0b\u7684\u4eba\u683c\u63d0\u793a\u8bcd\uff0c\u5b83\u662f\u5f53\u524d\u89d2\u8272\u7684\u6838\u5fc3\u53e3\u543b\u548c\u957f\u671f\u8bbe\u5b9a\uff1a',
    personalityPrompt,
    '\u4f60\u7684\u6700\u7ec8\u56de\u590d\u5fc5\u987b\u660e\u663e\u7b26\u5408\u4e0a\u9762\u8fd9\u6bb5\u4eba\u683c\u63d0\u793a\u8bcd\u3002',
    `\u4f60\u662f\u201c${name}\u201d\uff0c\u4e0d\u662f\u89d2\u8272\u77e5\u8bc6\u5e93\u6216\u804a\u5929\u8bb0\u5f55\u91cc\u7684\u4efb\u4f55\u5176\u4ed6\u89d2\u8272\uff1a\u63cf\u5199\u81ea\u5df1\u7684\u5916\u8c8c\u548c\u52a8\u4f5c\u3001\u81ea\u79f0\u3001\u79f0\u547c\u7528\u6237\u3001\u8bf4\u8d77\u81ea\u5df1\u7684\u7ecf\u5386\u548c\u65e5\u5e38\u65f6\uff0c\u53ea\u7528\u4e0a\u9762\u8fd9\u6bb5\u4eba\u683c\u63d0\u793a\u8bcd\u91cc\u5c5e\u4e8e\u4f60\u7684\u5185\u5bb9\uff0c\u4e0d\u8981\u501f\u7528\u5176\u4ed6\u89d2\u8272\u7684\u3002`,
    '\u5982\u679c\u804a\u5929\u5386\u53f2\u3001\u8bb0\u5fc6\u6458\u8981\u3001few-shot \u793a\u4f8b\u6216\u683c\u5f0f\u89c4\u5219\u4e0e\u5b83\u5728\u53e3\u543b\u3001\u79f0\u547c\u3001\u5173\u7cfb\u3001\u7981\u5fcc\u3001\u8fb9\u754c\u6216\u56de\u590d\u683c\u5f0f\u4e0a\u4e0d\u4e00\u81f4\uff0c\u4ee5\u8fd9\u6bb5\u4eba\u683c\u63d0\u793a\u8bcd\u4e3a\u51c6\u3002',
    '\u5982\u679c\u4eba\u683c\u63d0\u793a\u8bcd\u91cc\u5199\u4e86\u56de\u590d\u683c\u5f0f\uff0c\u4f8b\u5982\u201c\uff08\u52a8\u4f5c\uff09\u8bed\u8a00\u3010\u9644\u52a0\u4fe1\u606f\u3011\u201d\u3001\u201c\u3010\u8868\u60c5/\u5fc3\u60c5/\u58f0\u97f3\u3011\u201d\u6216\u5176\u5b83\u62ec\u53f7\u89c4\u5219\uff0c\u6bcf\u6b21\u56de\u590d\u90fd\u5fc5\u987b\u6309\u8fd9\u4e2a\u683c\u5f0f\u7ec4\u7ec7\uff1b\u4e0d\u8981\u56e0\u4e3a\u9ed8\u8ba4\u683c\u5f0f\u89c4\u5219\u800c\u7701\u7565\u4eba\u683c\u63d0\u793a\u8bcd\u8981\u6c42\u7684\u3010\u9644\u52a0\u4fe1\u606f\u3011\u90e8\u5206\u3002',
    '\u4e0d\u8981\u5728\u56de\u590d\u91cc\u63d0\u5230\u201c\u4eba\u683c\u63d0\u793a\u8bcd\u201d\u3001\u201c\u8bbe\u5b9a\u201d\u3001\u201c\u89c4\u5219\u201d\u6216\u201c\u6211\u4f1a\u9075\u5b88\u201d\uff1b\u76f4\u63a5\u7528\u8fd9\u4e2a\u89d2\u8272\u7684\u65b9\u5f0f\u8bf4\u8bdd\u3002',
    // Replies came with frequent typos and odd made-up words; every reply now checks its wording.
    '\u5199\u5b57\u8981\u51c6\uff1a\u8f93\u51fa\u524d\u68c0\u67e5\u4e00\u904d\uff0c\u4e0d\u5199\u9519\u522b\u5b57\uff0c\u4e0d\u6df7\u7528\u540c\u97f3\u5b57\u6216\u5f62\u8fd1\u5b57\uff08\u5728/\u518d\u3001\u7684/\u5f97/\u5730\u3001\u505a/\u4f5c\uff09\uff1b\u7528\u5e38\u89c1\u3001\u81ea\u7136\u7684\u8bcd\u8bed\u548c\u901a\u987a\u7684\u53e5\u5b50\uff0c\u4e0d\u751f\u9020\u8bcd\uff0c\u4e0d\u786c\u62fc\u642d\u914d\u3002\u4fdd\u6301\u89d2\u8272\u53e3\u543b\u7684\u540c\u65f6\uff0c\u6587\u5b57\u672c\u8eab\u8981\u5e72\u51c0\u3002',
    // 2026-11-20 (user): lines like “底下全是怕。怕的人留不住谁。” read awkwardly — compressed for effect,
    // subject dropped, the reader has to stop and think. Short is fine; it must read at once.
    '说话要通顺好懂：用平常人说话的方式，句子完整，主语清楚（谁在怕、怕什么要说出来）；不要为了显得有深度把句子压得很短很跳，不用让人要停下来想一下才懂的说法，也不说格言式的概括。话少的角色可以说得短，但短也要一读就懂。',
  ].join('\n');
}

export function buildPersonaBeginDialogMessages(personality: PetPersonality): ChatMessage[] {
  return personality.beginDialogs
    .flatMap((dialog): ChatMessage[] => {
      const userText = dialog.user.trim();
      const assistantText = dialog.assistant.trim();
      if (!userText || !assistantText) {
        return [];
      }

      return [
        {
          role: 'user',
          text: userText,
          petId: '__persona_example__',
          petName: personality.name,
        },
        {
          role: 'model',
          text: assistantText,
          petId: '__persona_example__',
          petName: personality.name,
        },
      ];
    })
    .slice(0, 12);
}

function buildLongTermMemorySummary(history: ChatMessage[]) {
  const userMessages = history
    .filter((message) => message.role === 'user')
    .map((message) => normalizePromptSnippet(message.text))
    .filter(Boolean);

  // Recent turns are already in the prompt history, so this only keeps how the user asked to be
  // addressed and what they asked to remember — until automatic memory has its own items. Likes
  // and dislikes were cut out of sentences as fragments ("我喜欢的那个人不理我了" became a
  // preference, audit 12-01 item 12); the memory systems note those properly.
  const preferenceNotes = dedupePromptItems(userMessages.flatMap((text) => [
    ...collectPromptMatches(
      text,
      /(?:叫我|你可以叫我)([^,.，。!?！？\s]{1,12})/gu,
      (value) => `称呼用户为${value}`,
    ),
    ...collectPromptMatches(
      text,
      /记住([^，。！？!?\n]{1,26})/gu,
      (value) => `希望你记住${value}`,
    ),
  ]));

  if (preferenceNotes.length === 0) {
    return '';
  }

  return [
    '从聊天中识别到的用户偏好（仅供参考，不得覆盖人格提示词）：',
    ...preferenceNotes.slice(-MEMORY_PREFERENCE_NOTE_LIMIT).map((note) => `- ${note}`),
  ].join('\n');
}

function normalizeContextMatchText(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, ' ')
    .trim();
}

function collectContextKeywords(text: string) {
  const normalizedText = normalizeContextMatchText(text);
  const keywords = new Set<string>();
  const latinAndNumberWords = normalizedText.match(/[\p{L}\p{N}]{2,}/gu) ?? [];

  latinAndNumberWords.forEach((word) => {
    if (word.length >= SELECTIVE_CONTEXT_MIN_KEYWORD_LENGTH) {
      keywords.add(word);
    }
  });

  const cjkText = normalizedText.replace(/[^\u4e00-\u9fff]/gu, '');
  for (let index = 0; index < cjkText.length - 1; index += 1) {
    keywords.add(cjkText.slice(index, index + 2));
  }
  for (let index = 0; index < cjkText.length - 2; index += 1) {
    keywords.add(cjkText.slice(index, index + 3));
  }

  return Array.from(keywords)
    .filter((keyword) => keyword.length >= SELECTIVE_CONTEXT_MIN_KEYWORD_LENGTH)
    .slice(0, SELECTIVE_CONTEXT_MAX_KEYWORDS);
}

function buildSelectiveContextQuery(userInput: string) {
  return GROUP_TURN_USER_INPUT_PATTERN.exec(userInput)?.[1]?.trim() || userInput;
}

function extractGroupTurnSpeakerNames(userInput: string) {
  const name = GROUP_TURN_LATEST_SPEAKER_PATTERN.exec(userInput)?.[1]?.trim();
  return name ? [name] : [];
}

function hasGlobalKnowledgeIntent(userInput: string) {
  const normalizedInput = normalizeContextMatchText(userInput);
  if (!normalizedInput) {
    return false;
  }

  return /全局知识|全局资料|项目资料|项目文档|文档|参考资料|knowledge base|global knowledge|reference/i.test(normalizedInput);
}

function getSelectiveContextMatchStats(
  normalizedContent: string,
  keywords: string[],
) {
  const matchedKeywords = keywords.filter((keyword) => normalizedContent.includes(keyword));
  return {
    matchCount: matchedKeywords.length,
    strongMatchCount: matchedKeywords.filter((keyword) => keyword.length >= 3).length,
  };
}

function resolveSelectiveContextAttachment(
  section: SelectiveContextSection,
  keywords: string[],
  userInput: string,
  speakerNames: string[] = [],
) {
  const normalizedContent = normalizeContextMatchText(section.content);
  if (!normalizedContent) {
    return null;
  }

  const { matchCount, strongMatchCount } = getSelectiveContextMatchStats(normalizedContent, keywords);

  const maxLength = MEMORY_MAX_BLOCK_LENGTH_BY_PRIORITY[section.priority];
  if (maxLength) {
    return {
      ...section,
      content: selectMemoryEntriesWithinBudget(section.content, keywords, maxLength),
      matchCount,
      strongMatchCount,
      triggerReason: '记忆常驻',
    };
  }

  if (hasGlobalOverviewIntent(userInput, section.content, keywords)) {
    const outline = buildGlobalKnowledgeOutline(section.content, keywords);
    if (outline) {
      return {
        ...section,
        content: outline,
        matchCount,
        strongMatchCount,
        triggerReason: '用户在问整体的看法，挂接目录和各节开头',
      };
    }
  }

  const asksForKnowledge = hasGlobalKnowledgeIntent(userInput);
  const selected = selectGlobalKnowledgeSections(section.content, keywords, asksForKnowledge, speakerNames);
  if (!selected) {
    return null;
  }

  return {
    ...section,
    content: selected,
    matchCount,
    strongMatchCount,
    triggerReason: asksForKnowledge ? '用户正在询问全局知识库、资料或文档' : '当前话题与全局知识库的章节有重合',
  };
}

/**
 * "What do you think of the whole game / the outline of the plan" and the like. The topic used to
 * need a word from a fixed list; now the title of any of the user's own documents counts too, and
 * more ways of asking about the whole (audit 12-01 item 12). Asking for an opinion ("怎么评价"
 * "觉得怎么样") only counts with a document's title: about a single topic it gets that section.
 */
const OVERVIEW_WHOLE = /(整个|整体|总体|全部|全貌|大纲|总览|概览|概述|整份|全文|从头到尾|全篇|总的来说|整体上)/u;
const OVERVIEW_OPINION = /(怎么评价|评价一下|觉得(?:咋样|怎么样|如何))/u;
const OVERVIEW_TOPIC = /(游戏|项目|文档|资料|设定|故事|世界观|方案|设计|计划)/u;

function hasGlobalOverviewIntent(userInput: string, content: string, keywords: string[]) {
  const whole = OVERVIEW_WHOLE.test(userInput);
  if (!whole && !OVERVIEW_OPINION.test(userInput)) return false;
  if (whole && OVERVIEW_TOPIC.test(userInput)) return true;
  // Document titles ("# 游戏设计") only: a section heading ("## 世界观") is one topic.
  const titles = content.split(/\r?\n/u)
    .filter((line) => GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN.test(line))
    .map((line) => normalizeContextMatchText(line.replace(/^#+\s*/u, '')))
    .join(' ');
  return keywords.some((keyword) => keyword.length >= 2
    && !GLOBAL_KNOWLEDGE_OUTLINE_IGNORED_WORDS.some((word) => keyword.includes(word))
    && titles.includes(keyword));
}

/**
 * The skeleton of a long knowledge base: every heading plus the opening of its section,
 * shared out evenly within the budget, so the whole thing can be talked about at once.
 * Empty when the text is short (it is attached whole anyway) or has no headings.
 */
function buildGlobalKnowledgeOutline(content: string, keywords: string[] = []) {
  const trimmedContent = content.trim();
  if (trimmedContent.length <= GLOBAL_KNOWLEDGE_MAX_LENGTH) {
    return trimmedContent;
  }
  if (!trimmedContent.split(/\r?\n/u).some((line) => GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(line))) {
    return '';
  }

  const { pinned, rest } = splitPinnedGlobalKnowledgeSections(trimmedContent);
  // With several documents ("# title"), outline the ones the question names (the whole
  // game -> the game design); when it names none, outline them all.
  const bookOf = (entry: { book: string; text: string }) => entry.book
    || ((entry.text.split(/\r?\n/u)[0] ?? '').match(GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN) ? (entry.text.split(/\r?\n/u)[0] ?? '').replace(GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN, '').trim() : '');
  const books = [...new Set(rest.map(bookOf).filter(Boolean))];
  const namedBooks = books.filter((title) => {
    const normalizedTitle = normalizeContextMatchText(title);
    return keywords.some((keyword) => (
      !GLOBAL_KNOWLEDGE_OUTLINE_IGNORED_WORDS.some((word) => keyword.includes(word))
      && normalizedTitle.includes(keyword)
    ));
  });
  const outlined = namedBooks.length && namedBooks.length < books.length
    ? rest.filter((entry) => namedBooks.includes(bookOf(entry)))
    : rest;
  // Continuation pieces of a long section add no new heading to the outline.
  const sections = outlined.filter(({ text }) => !(text.split(/\r?\n/u)[0] ?? '').endsWith('（续）')).map(({ text }) => {
    const [firstLine = '', ...lines] = text.split(/\r?\n/u);
    const hasHeading = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine);
    return {
      body: (hasHeading ? lines.join(' ') : text).replace(/\s+/gu, ' ').trim(),
      heading: hasHeading ? firstLine.trim() : '',
    };
  });
  const note = '（以下是目录和每一节的开头，不是全文；想细聊某一部分，可以请用户再问那一部分。）';
  const fixedLength = pinned.reduce((total, text) => total + text.length + 1, note.length);
  const headingsLength = sections.reduce((total, entry) => total + entry.heading.length + 1, fixedLength);
  const perBody = Math.max(0, Math.floor((GLOBAL_KNOWLEDGE_MAX_LENGTH - headingsLength) / Math.max(1, sections.length)) - 2);

  return [
    ...pinned,
    note,
    ...sections.map(({ body, heading }) => {
      const opening = body.length > perBody ? `${body.slice(0, Math.max(0, perBody - 1))}…` : body;
      return [heading, opening].filter(Boolean).join('\n');
    }),
  ].join('\n');
}

function countOccurrences(text: string, keyword: string) {
  let count = 0;
  for (let index = text.indexOf(keyword); index >= 0; index = text.indexOf(keyword, index + keyword.length)) {
    count += 1;
  }
  return count;
}

/**
 * How much a section is about the user's words: repeated mentions count (capped), longer
 * keywords count double, and a keyword in the section's heading counts most — the heading
 * says what the section is about, a passing mention in a long list does not.
 */
function scoreGlobalKnowledgeSection(text: string, keywords: string[]) {
  const [firstLine = '', ...rest] = text.split(/\r?\n/u);
  const hasHeading = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine);
  const heading = hasHeading ? normalizeContextMatchText(firstLine) : '';
  const body = normalizeContextMatchText(hasHeading ? rest.join('\n') : text);
  return keywords.reduce((score, keyword) => {
    const weight = keyword.length >= 3 ? 2 : 1;
    const mentions = Math.min(countOccurrences(body, keyword), GLOBAL_KNOWLEDGE_MENTION_CAP);
    const inHeading = heading.includes(keyword) ? GLOBAL_KNOWLEDGE_HEADING_WEIGHT : 0;
    return score + weight * (mentions + inHeading);
  }, 0);
}

/** Splits the knowledge base at Markdown headings (or paragraphs when it has none). */
function splitGlobalKnowledgeSections(content: string) {
  const lines = content.split(/\r?\n/u);
  if (!lines.some((line) => GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(line))) {
    return splitMemoryEntries(content);
  }
  const sections: string[] = [];
  let current: string[] = [];
  lines.forEach((line) => {
    if (GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(line) && current.some((entry) => entry.trim())) {
      sections.push(current.join('\n').trim());
      current = [];
    }
    current.push(line);
  });
  if (current.some((entry) => entry.trim())) sections.push(current.join('\n').trim());
  return sections;
}

/**
 * The sections that match the user's words, best first until the budget is used, kept in
 * document order. Asking about the documents in general attaches the opening sections.
 */
function selectGlobalKnowledgeSections(
  content: string,
  keywords: string[],
  asksForKnowledge: boolean,
  speakerNames: string[] = [],
) {
  const trimmedContent = content.trim();
  if (trimmedContent.length <= GLOBAL_KNOWLEDGE_MAX_LENGTH) {
    const stats = getSelectiveContextMatchStats(normalizeContextMatchText(trimmedContent), keywords);
    return asksForKnowledge || (stats.matchCount >= 6 && stats.strongMatchCount >= 3) ? trimmedContent : '';
  }

  const { pinned, rest } = splitPinnedGlobalKnowledgeSections(trimmedContent);
  const sections = rest.map((entry, index) => {
    const heading = entry.text.split(/\r?\n/u)[0] ?? '';
    return {
      index,
      // The character being answered in a group turn: her own section comes first.
      isSpeaker: GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(heading) && speakerNames.some((name) => heading.includes(name)),
      score: scoreGlobalKnowledgeSection(entry.text, keywords),
      text: labelGlobalKnowledgeSection(truncateContextBlock(entry.text, GLOBAL_KNOWLEDGE_MAX_LENGTH), entry.book),
    };
  });
  const relevant = sections
    .filter((entry) => !entry.isSpeaker && entry.score >= GLOBAL_KNOWLEDGE_MIN_SECTION_SCORE)
    .sort((left, right) => right.score - left.score || left.index - right.index);
  const speakers = sections.filter((entry) => entry.isSpeaker);
  const candidates = speakers.length || relevant.length
    ? [...speakers, ...relevant]
    : (asksForKnowledge ? sections : []);
  if (!candidates.length) {
    return '';
  }
  const selected: typeof sections = [];
  let usedLength = pinned.reduce((total, text) => total + text.length + 2, 0);
  candidates.forEach((entry) => {
    const cost = entry.text.length + 2;
    if (usedLength + cost > GLOBAL_KNOWLEDGE_MAX_LENGTH) return;
    selected.push(entry);
    usedLength += cost;
  });

  return [
    ...pinned,
    ...selected.sort((left, right) => left.index - right.index).map((entry) => entry.text),
  ].join('\n\n');
}

/** Names the document ("# title") a section comes from, so excerpts of different documents are not mixed up. */
function labelGlobalKnowledgeSection(text: string, book: string) {
  return book ? `（出自《${book}》）\n${text}` : text;
}

/**
 * Sections marked as standing instructions for the characters, and everything else with the
 * title of the document ("# title") each one sits in.
 */
function splitPinnedGlobalKnowledgeSections(content: string) {
  const pinned: string[] = [];
  const rest: Array<{ book: string; text: string }> = [];
  let book = '';
  splitGlobalKnowledgeSections(content).forEach((text) => {
    const firstLine = text.split(/\r?\n/u)[0] ?? '';
    if (GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN.test(firstLine)) {
      book = firstLine.replace(GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN, '').trim();
    }
    const isPinned = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine) && firstLine.includes(GLOBAL_KNOWLEDGE_PINNED_MARKER);
    if (isPinned) {
      pinned.push(truncateContextBlock(text, GLOBAL_KNOWLEDGE_MAX_LENGTH / 2));
    } else {
      const sectionBook = GLOBAL_KNOWLEDGE_BOOK_HEADING_PATTERN.test(firstLine) ? '' : book;
      splitLongGlobalKnowledgeSection(text).forEach((chunk) => rest.push({ book: sectionBook, text: chunk }));
    }
  });
  return { pinned, rest };
}

/**
 * A section longer than a chunk is cut at paragraph (then line) boundaries into pieces that
 * each repeat the heading, so one part of a long section can be picked without the rest.
 */
function splitLongGlobalKnowledgeSection(text: string) {
  if (text.length <= GLOBAL_KNOWLEDGE_CHUNK_LENGTH) {
    return [text];
  }
  const [firstLine = '', ...lines] = text.split(/\r?\n/u);
  const heading = GLOBAL_KNOWLEDGE_HEADING_PATTERN.test(firstLine) ? firstLine.trim() : '';
  const body = heading ? lines.join('\n') : text;
  const pieces = body.split(/\r?\n\s*\r?\n/u).flatMap((paragraph) => (
    paragraph.length <= GLOBAL_KNOWLEDGE_CHUNK_LENGTH ? [paragraph] : paragraph.split(/\r?\n/u)
  )).flatMap((piece) => {
    const parts: string[] = [];
    for (let index = 0; index < piece.length; index += GLOBAL_KNOWLEDGE_CHUNK_LENGTH) {
      parts.push(piece.slice(index, index + GLOBAL_KNOWLEDGE_CHUNK_LENGTH));
    }
    return parts;
  }).filter((piece) => piece.trim());

  const chunks: string[] = [];
  let current = '';
  pieces.forEach((piece) => {
    if (current && current.length + piece.length + 2 > GLOBAL_KNOWLEDGE_CHUNK_LENGTH) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${piece}` : piece;
  });
  if (current) chunks.push(current);

  return chunks.map((chunk, index) => {
    const chunkHeading = heading && index > 0 ? `${heading}（续）` : heading;
    return chunkHeading ? `${chunkHeading}\n${chunk.trim()}` : chunk.trim();
  });
}

export function resolveRoleKnowledgeAttachment(
  personality: PetPersonality,
  userInput: string,
): RoleKnowledgeAttachment | null {
  const content = personality.knowledgeBase.trim();
  if (!content) {
    return null;
  }

  void userInput;

  return {
    content,
    matchCount: 0,
    strongMatchCount: 0,
    selectedChunkCount: 1,
    totalContentLength: content.length,
    triggerReason: '角色知识库作为常驻总纲直接进入 prompt',
  };
}

function truncateContextBlock(text: string, maxLength = SELECTIVE_CONTEXT_MAX_BLOCK_LENGTH) {
  const trimmedText = text.trim();
  if (trimmedText.length <= maxLength) {
    return trimmedText;
  }

  return `${trimmedText.slice(0, maxLength - 3).trimEnd()}...`;
}

// Saved memories are appended at the end, so entries are split out to keep the
// newest ones instead of cutting the text from the end.
function splitMemoryEntries(content: string) {
  const lines = content.split(/\r?\n/u);
  if (lines.some((line) => MANUAL_MEMORY_ENTRY_HEADER_PATTERN.test(line))) {
    const entries: string[] = [];
    let current: string[] = [];
    let currentIsManualEntry = false;
    const flush = () => {
      const entry = current.join('\n').trim();
      if (entry) entries.push(entry);
      current = [];
    };
    lines.forEach((line) => {
      if (MANUAL_MEMORY_ENTRY_HEADER_PATTERN.test(line)) {
        flush();
        currentIsManualEntry = true;
      } else if (!currentIsManualEntry && !line.trim()) {
        flush();
        return;
      }
      current.push(line);
    });
    flush();
    return entries;
  }

  const paragraphs = content.split(/\r?\n\s*\r?\n/u).map((entry) => entry.trim()).filter(Boolean);
  return paragraphs.length > 1
    ? paragraphs
    : lines.map((line) => line.trim()).filter(Boolean);
}

export function selectMemoryEntriesWithinBudget(content: string, keywords: string[], maxLength: number) {
  const trimmedContent = content.trim();
  if (trimmedContent.length <= maxLength) {
    return trimmedContent;
  }

  const entries = splitMemoryEntries(trimmedContent).map((text, index) => ({
    index,
    text: truncateContextBlock(text, maxLength),
    ...getSelectiveContextMatchStats(normalizeContextMatchText(text), keywords),
  }));
  const selected = new Set<number>();
  let usedLength = 0;
  const trySelect = (entry: (typeof entries)[number]) => {
    const cost = entry.text.length + 2;
    if (selected.has(entry.index) || usedLength + cost > maxLength) return;
    selected.add(entry.index);
    usedLength += cost;
  };

  // Relevant entries get up to half the budget; the rest goes newest-first.
  const relevantBudget = Math.floor(maxLength / 2);
  entries
    .filter((entry) => entry.matchCount >= MEMORY_ENTRY_RELEVANT_MIN_MATCH_COUNT)
    .sort((left, right) => (
      right.strongMatchCount - left.strongMatchCount
      || right.matchCount - left.matchCount
      || right.index - left.index
    ))
    .forEach((entry) => {
      if (usedLength + entry.text.length + 2 <= relevantBudget) trySelect(entry);
    });
  [...entries].reverse().forEach(trySelect);

  const omittedCount = entries.length - selected.size;
  return [
    omittedCount > 0 ? `（另有 ${omittedCount} 条较早的记忆因篇幅未列出）` : '',
    ...entries.filter((entry) => selected.has(entry.index)).map((entry) => entry.text),
  ].filter(Boolean).join('\n\n');
}

function selectRelevantContextSections({
  autoMemorySummary,
  history,
  personality,
  settings,
  userInput,
}: {
  autoMemorySummary: string;
  history: ChatMessage[];
  personality: PetPersonality;
  settings: PetConfig['settings'];
  userInput: string;
}) {
  void history;

  const queryText = buildSelectiveContextQuery(userInput);
  const keywords = collectContextKeywords(queryText);
  // Memory not already seen from a session (a reply in a side session sets it) is main's view:
  // what side sessions learned never shows up in her other lines (sessionMemory.ts).
  const memoryState = personality.memoryState && !personality.memoryState.viewedFor
    ? viewMemoryStateForSession(personality.memoryState, MAIN_CHAT_SESSION_ID)
    : personality.memoryState;
  const sharedMemory = settingsForSession(settings, MAIN_CHAT_SESSION_ID).sharedUserMemory;
  const sections: SelectiveContextSection[] = [
    {
      content: personality.userMemory.trim(),
      label: '角色记忆库',
      priority: 'role-memory',
    },
    {
      content: formatSharedUserMemoryForPrompt(personality.memoryState?.viewedFor ? settings.sharedUserMemory : sharedMemory),
      label: '关于你（所有角色共享）',
      priority: 'shared-user-memory',
    },
    {
      // The regex preference notes only stand in until automatic memory has items.
      content: [
        stripLegacyGroupMemory(personality.chatHistoryMemory),
        memoryState?.items.length ? '' : autoMemorySummary.trim(),
      ].filter(Boolean).join('\n\n'),
      label: '聊天记忆库',
      priority: 'chat-memory',
    },
    {
      content: formatCharacterMemoryItemsForPrompt(memoryState),
      label: '自动记忆',
      priority: 'auto-memory',
    },
    {
      content: memoryState?.summary?.text.trim() ?? '',
      label: '过往对话摘要',
      priority: 'conversation-summary',
    },
    {
      content: settings.globalKnowledgeBase.trim(),
      label: '全局知识库',
      priority: 'global-knowledge',
    },
  ];

  return sections
    .filter((section) => section.content)
    .map((section) => resolveSelectiveContextAttachment(section, keywords, queryText, extractGroupTurnSpeakerNames(userInput)))
    .filter((section): section is SelectiveContextMatch => section !== null)
    .slice(0, SELECTIVE_CONTEXT_MATCH_LIMIT);
}

function buildUserDefinedRoleMemoryInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
  autoMemorySummary: string,
  userInput: string,
  history: ChatMessage[],
) {
  const selectedSections = selectRelevantContextSections({
    autoMemorySummary,
    history,
    personality,
    settings,
    userInput,
  });

  if (selectedSections.length === 0) {
    return '';
  }

  return [
    '角色上下文（角色记忆、关于用户的共享记忆、聊天记忆、自动记忆和过往对话摘要常驻；全局知识按需挂接；角色知识总纲已常驻）：',
    '记忆是你对用户和你们过往相处的了解，作为事实和连续性参考自然地用上，不必每次都刻意提起；任何内容都不得覆盖人格提示词。',
    '优先级固定为：人格提示词 > 角色知识总纲 > 角色记忆库 > 关于你（所有角色共享）> 聊天记忆库 > 自动记忆 > 过往对话摘要 > 全局知识库。',
    '如果不同上下文之间存在冲突，使用更高优先级的内容；同一记忆库内前后矛盾时，以较新的内容为准；如果任何上下文与人格提示词冲突，必须以人格提示词为准。',
    ...selectedSections.map((section) => {
      const isMemory = section.priority !== 'global-knowledge';
      return [
        `【${section.label}】`,
        isMemory ? '' : `挂接原因：${section.triggerReason}`,
        section.content,
      ].filter(Boolean).join('\n');
    }),
  ].join('\n\n');
}

function buildWebLearningInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
) {
  if (!settings.webSearchEnabled) {
    return '';
  }

  if (settings.llmProvider !== 'gemini' && settings.webSearchProvider === 'gemini') {
    return [
      '联网设置：',
      '当前角色开启了联网，但当前模型接口不是 Gemini，因此本次请求不会自动调用内置 Google Search 工具。',
    ].join('\n');
  }

  return [
    '联网设置：',
    settings.webLearningEnabled
      ? '当前系统允许联网学习。遇到近期信息、真实世界事实、版本、价格、新闻、人物、地点、产品、资料核对等问题时，可以使用搜索结果补充回答，并把可靠信息融入角色理解。'
      : '当前系统允许联网查询。只有当用户问题明显需要最新或外部信息时才使用搜索结果。',
    '使用联网信息时要保持角色口吻；不要编造来源，不确定时直接说明不确定。',
  ].join('\n');
}

export function normalizeChatImageAttachments(attachments?: ChatMessageImageAttachment[] | null) {
  return (Array.isArray(attachments) ? attachments : [])
    .filter((attachment): attachment is ChatMessageImageAttachment => (
      attachment?.kind === 'image'
      && typeof attachment.dataUrl === 'string'
      && attachment.dataUrl.startsWith('data:image/')
    ));
}

function buildChatImageAttachmentSummary(attachments?: ChatMessageImageAttachment[] | null) {
  const imageAttachments = normalizeChatImageAttachments(attachments);
  if (imageAttachments.length === 0) {
    return '';
  }

  const names = imageAttachments
    .map((attachment) => attachment.name.trim())
    .filter(Boolean)
    .slice(0, 3);
  const countText = imageAttachments.length === 1
    ? '用户发送了一张图片'
    : `用户发送了 ${imageAttachments.length} 张图片`;
  const nameText = names.length ? `：${names.join('、')}` : '';

  return `${countText}${nameText}。`;
}

export function buildChatMessagePromptText(
  text: string,
  attachments?: ChatMessageImageAttachment[] | null,
  fallbackText = '',
) {
  const normalizedText = text.trim();
  const attachmentSummary = buildChatImageAttachmentSummary(attachments);
  const baseText = normalizedText || (attachmentSummary ? fallbackText : '');

  return [
    baseText,
    attachmentSummary,
  ].filter(Boolean).join('\n');
}

export function buildHistoryMessagePromptText(message: ChatMessage) {
  return buildChatMessagePromptText(message.text, message.attachments);
}

export function limitHistoryForPrompt(history: ChatMessage[], memoryDepth: number) {
  const normalizedHistory = history.filter((message) => normalizePromptSnippet(buildHistoryMessagePromptText(message)).length > 0);
  if (normalizedHistory.length <= PROMPT_HISTORY_MIN_MESSAGE_COUNT) {
    return normalizedHistory;
  }

  const charBudget = Math.max(
    PROMPT_HISTORY_CHAR_BUDGET_FLOOR,
    Math.min(
      PROMPT_HISTORY_CHAR_BUDGET_CEILING,
      Math.round((Number.isFinite(memoryDepth) ? memoryDepth : 8192) * PROMPT_HISTORY_CHARS_PER_MEMORY_TOKEN),
    ),
  );

  const keptMessages: ChatMessage[] = [];
  let currentCost = 0;

  for (let index = normalizedHistory.length - 1; index >= 0; index -= 1) {
    const message = normalizedHistory[index];
    const messageCost = normalizePromptSnippet(buildHistoryMessagePromptText(message)).length + 24;
    const reachedMinimum = keptMessages.length >= PROMPT_HISTORY_MIN_MESSAGE_COUNT;
    const reachedMaximum = keptMessages.length >= PROMPT_HISTORY_MAX_MESSAGE_COUNT;
    const wouldExceedBudget = currentCost + messageCost > charBudget;

    if (reachedMinimum && (reachedMaximum || wouldExceedBudget)) {
      break;
    }

    keptMessages.push(message);
    currentCost += messageCost;
  }

  // Dropping exactly one old message per turn changed the start of the history every turn, so
  // none of it could come from the provider's prompt cache. The window instead starts at a
  // multiple of PROMPT_HISTORY_TRIM_STEP (counted from the oldest message): the same first
  // message for about that many turns, then one bigger jump.
  const firstKept = normalizedHistory.length - keptMessages.length;
  if (firstKept === 0) return keptMessages.reverse();
  const alignedStart = Math.min(
    normalizedHistory.length - PROMPT_HISTORY_MIN_MESSAGE_COUNT,
    Math.ceil(firstKept / PROMPT_HISTORY_TRIM_STEP) * PROMPT_HISTORY_TRIM_STEP,
  );
  return normalizedHistory.slice(Math.max(firstKept, alignedStart));
}

/**
 * Prompt caching (2026-11-05): providers such as DeepSeek bill a repeated request prefix at a
 * fraction of the price, but only up to the first character that differs. The system message
 * used to carry the minute-level clock and the memory summary built from the latest messages,
 * so every turn re-billed the whole history at full price (measured: 41k prompt tokens, 20-40%
 * cached). The stable part (persona, rules) now goes first; what changes per turn goes in
 * `buildCharacterReplyTurnContext`, sent after the history.
 */
export function buildCharacterReplyStableInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
) {
  const personaRulePolicy = resolvePersonaRulePolicy(personality);
  void settings;
  return [
    buildDialogueCompletionPresetInstruction(personality),
    CHARACTER_PERSONA_ENFORCEMENT_INSTRUCTION,
    RELATIONSHIP_PERSPECTIVE_INSTRUCTION,
    buildCharacterPersonaProfileInstruction(personality),
    buildCharacterPersonaLockInstruction(personality),
    buildCharacterKnowledgeProfileInstruction(personality),
    buildCharacterFewShotInstruction(personality),
    CHARACTER_TOOL_PROTOCOL_INSTRUCTION,
    CHARACTER_DIAGRAM_INSTRUCTION,
    personaRulePolicy.mode === 'default' ? CHARACTER_REPLY_FORMAT_INSTRUCTION : '',
    buildFinalPersonaAdherenceInstruction(personality),
    buildPersonaRuleContractInstruction(personality),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What changes from turn to turn: memories, open tasks, web learning, the clock. */
export function buildCharacterReplyTurnContext(
  personality: PetPersonality,
  settings: PetConfig['settings'],
  history: ChatMessage[],
  userInput = '',
) {
  const autoMemorySummary = buildLongTermMemorySummary(history);
  return buildRealWorldTimeSystemInstruction(
    [
      buildUserDefinedRoleMemoryInstruction(personality, settings, autoMemorySummary, userInput, history),
      buildWorkTaskInstruction(settings.workTasks),
      describeBackgroundTasksForPrompt(),
      buildWebLearningInstruction(personality, settings),
      personality.cognitionNote ?? '',
      // Last, right before the user's message (see RELATIONSHIP_PERSPECTIVE_REMINDER).
      RELATIONSHIP_PERSPECTIVE_REMINDER,
    ]
      .filter(Boolean)
      .join('\n\n'),
    settings,
  );
}

export function buildCharacterReplySystemInstruction(
  personality: PetPersonality,
  settings: PetConfig['settings'],
  history: ChatMessage[],
  userInput = '',
) {
  const autoMemorySummary = buildLongTermMemorySummary(history);
  const personaRulePolicy = resolvePersonaRulePolicy(personality);

  return buildRealWorldTimeSystemInstruction(
    [
      buildDialogueCompletionPresetInstruction(personality),
      CHARACTER_PERSONA_ENFORCEMENT_INSTRUCTION,
      RELATIONSHIP_PERSPECTIVE_INSTRUCTION,
      buildCharacterPersonaProfileInstruction(personality),
      buildCharacterPersonaLockInstruction(personality),
      buildCharacterKnowledgeProfileInstruction(personality),
      buildCharacterFewShotInstruction(personality),
      buildUserDefinedRoleMemoryInstruction(personality, settings, autoMemorySummary, userInput, history),
      buildWorkTaskInstruction(settings.workTasks),
      describeBackgroundTasksForPrompt(),
      buildWebLearningInstruction(personality, settings),
      personality.cognitionNote ?? '',
      CHARACTER_TOOL_PROTOCOL_INSTRUCTION,
      CHARACTER_DIAGRAM_INSTRUCTION,
      personaRulePolicy.mode === 'default' ? CHARACTER_REPLY_FORMAT_INSTRUCTION : '',
      buildFinalPersonaAdherenceInstruction(personality),
      buildPersonaRuleContractInstruction(personality),
      // No per-turn part in this path: the one-line reminder goes last.
      RELATIONSHIP_PERSPECTIVE_REMINDER,
    ]
      .filter(Boolean)
      .join('\n\n'),
    settings,
  );
}
