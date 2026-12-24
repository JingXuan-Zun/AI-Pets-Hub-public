import { listConversationAgentBridgeTools } from './conversationAgentBridgeTools';
import { conversationDesktopIconTool } from './conversationDesktopIconTool';
import { conversationFileTool } from './conversationFileTools';
import { registerConversationToolProvider } from './conversationToolProviders';
import { conversationWindowArrangeTool } from './conversationWindowArrangeTool';
import { conversationWindowMoveTool } from './conversationWindowMoveTool';
import { listCapabilityTools } from './tools/capabilityTools';
import { memoryTool } from './tools/memoryTool';
import { todosTool } from './tools/todosTool';

// Adding a tool: write it in its own file (see tools/memoryTool.ts), then give it one line here.
// Its `order` fixes its place in the tool list; put new ones at the end so the start of the
// request stays the same and cacheable.

// The built-in sources of tools, in the order they have always had (see conversationToolProviders).
registerConversationToolProvider({
  id: 'platform-capabilities',
  order: 10,
  tools: (scope) => listCapabilityTools(scope.petId),
});
registerConversationToolProvider({ id: 'memory', order: 20, tools: () => [memoryTool] });
registerConversationToolProvider({ id: 'files', order: 30, tools: () => [conversationFileTool] });
registerConversationToolProvider({ id: 'desktop-icons', order: 40, tools: () => [conversationDesktopIconTool] });
registerConversationToolProvider({ id: 'window-move', order: 50, tools: () => [conversationWindowMoveTool, conversationWindowArrangeTool] });
registerConversationToolProvider({ id: 'todos', order: 60, tools: () => [todosTool] });
registerConversationToolProvider({
  id: 'desktop-session',
  order: 70,
  tools: (scope) => (scope.desktop?.tools ?? []).map((desktopTool) => ({
    changesState: () => Boolean(desktopTool.changesState),
    confirmation: () => null,
    definition: desktopTool.definition,
    run: (_runtime, args) => desktopTool.run(args),
    sequential: true,
  })),
});
registerConversationToolProvider({ id: 'agent-bridge', order: 80, tools: (scope) => listConversationAgentBridgeTools(scope) });
