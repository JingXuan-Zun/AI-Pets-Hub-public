import { listPlatformCapabilities, runPlatformCapability } from '../../../platform-capabilities/platformCapabilityRegistry';
import type { PlatformCapability } from '../../../platform-capabilities/platformCapabilityTypes';
import { isCapabilityEnabledForPet } from '../../../plugins/pluginCapabilityAccess';
import type { ConversationTool } from '../conversationToolContract';

// Every platform capability (settings, reminders, plugins…) as one tool each.

const CAPABILITY_PREFIX = 'cap_';

export function capabilityToolName(id: string) {
  return `${CAPABILITY_PREFIX}${id.replace(/[^a-zA-Z0-9_-]/gu, '__')}`;
}

function capabilityTool(capability: PlatformCapability): ConversationTool {
  const properties = Object.fromEntries(capability.args.map((arg) => [arg.key, {
    description: arg.description,
    type: arg.type,
    ...(arg.enumValues ? { enum: arg.enumValues } : {}),
  }]));
  return {
    confirmation: (args, request) => (capability.risk === 'change' && (capability.confirmWhen?.(args, request) ?? true) ? capability.describe(args) : null),
    ordered: capability.risk === 'change',
    ...(capability.irreversible ? { irreversible: capability.irreversible } : {}),
    definition: {
      function: {
        description: `【${capability.group}】${capability.title}。${capability.description}`,
        name: capabilityToolName(capability.id),
        parameters: {
          properties,
          required: capability.args.filter((arg) => arg.required).map((arg) => arg.key),
          type: 'object',
        },
      },
      type: 'function',
    },
    run: async (runtime, args) => {
      const result = await runPlatformCapability(runtime, { args, capability: capability.id });
      if (result.ok && result.endsReply) return { content: result.text, endsReply: result.endsReply };
      return result.ok ? result.text : `失败：${result.text}`;
    },
  };
}

/** The capabilities this character may use, in registry order. */
export function listCapabilityTools(petId: string | null) {
  return listPlatformCapabilities().filter((capability) => isCapabilityEnabledForPet(capability.id, petId)).map(capabilityTool);
}
