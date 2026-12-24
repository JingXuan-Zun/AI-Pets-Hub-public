import type { ChatMessage, PetPersonality } from '../../types';
import { activeDialogueCompletionPreset, resolveDialogueCompletionPresetText } from '../dialogueCompletionPresetText';
import { truncatePromptSnippet } from './promptText';

// What the prompt says about who she is: persona, knowledge outline, examples.

export function buildCharacterPersonaProfileInstruction(personality: PetPersonality) {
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

export function buildDialogueCompletionPresetInstruction(personality: PetPersonality) {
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

export function buildCharacterKnowledgeProfileInstruction(personality: PetPersonality) {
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

export function buildCharacterPersonaLockInstruction(personality: PetPersonality) {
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

export function buildCharacterFewShotInstruction(personality: PetPersonality) {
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

export function buildFinalPersonaAdherenceInstruction(personality: PetPersonality) {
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
