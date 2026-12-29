import type { AgentRuntimeExecutorContext } from '../../agentRuntimeExecutor';
import { executeMemoryAction } from '../../agentRuntimeMemoryTools';
import type { ConversationTool } from '../conversationToolContract';

export const memoryTool: ConversationTool = {
  confirmation: (args) => (args.action === 'forget' ? `让所有角色忘掉「关于你」里和“${String(args.query ?? '')}”有关的记忆` : null),
  // Forgetting cannot be taken back.
  irreversible: (args) => args.action === 'forget',
  definition: {
    function: {
      description: '「关于你」共享记忆：所有角色都知道的、关于用户本人的事实。recall 查询；remember 记住（默认直接记住；用户关掉“自动记住”时，要等用户在侧栏批准）；forget 删除。用户只是闲聊时不要调用。',
      name: 'memory',
      parameters: {
        properties: {
          action: { enum: ['recall', 'remember', 'forget'], type: 'string' },
          kind: { enum: ['profile', 'preference', 'promise', 'event', 'other'], type: 'string' },
          query: { description: 'recall/forget 的关键词', type: 'string' },
          value: { description: 'remember 时要记住的事实（“用户……”开头，细节写全，最多 300 字），只写用户自己说的内容，不写你的感受、安慰和评价：别的角色也会读到。不相干的几件事分几次记', type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  run: async (runtime, args) => {
    const result = await executeMemoryAction(
      { configRef: runtime.configRef, onUpdateConfig: runtime.onUpdateConfig, petId: runtime.petId } as unknown as AgentRuntimeExecutorContext,
      { goal: '', input: args, name: 'execute_memory_action' },
    );
    return result.responseText;
  },
};
