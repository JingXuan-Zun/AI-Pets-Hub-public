import type { ConversationTool } from '../conversationToolContract';

const todoLists = new WeakMap<object, string>();

/** A checklist the model keeps for long tasks so it does not lose the goal halfway. */
export const todosTool: ConversationTool = {
  confirmation: () => null,
  definition: {
    function: {
      description: '长任务（三步以上）的待办清单：开始时列出步骤，每完成一步就重新提交整张清单并把做完的标成 [x]。只是记给自己看的，不会显示给用户。',
      name: 'update_todos',
      parameters: {
        properties: { todos: { description: '整张清单，一行一项，例如 “[x] 打开记事本\n[ ] 输入文字”', type: 'string' } },
        required: ['todos'],
        type: 'object',
      },
    },
    type: 'function',
  },
  run: async (runtime, args) => {
    const todos = typeof args.todos === 'string' ? args.todos.trim() : '';
    if (!todos) return '需要 todos。';
    todoLists.set(runtime, todos);
    const left = todos.split(/\r?\n/u).filter((line) => /^\s*\[ \]/u.test(line)).length;
    return left ? `已更新，还剩 ${left} 项。` : '已更新，全部完成了；确认结果后回复用户。';
  },
};
