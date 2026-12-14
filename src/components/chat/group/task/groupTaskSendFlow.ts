import { desktopPetChatStore } from '../../../../chatStore';
import { resolveUserAddressedGroupChatSlot } from '../../chatGroupUserAddressing';
import type { PreparedChatSendRequest } from '../../chatMessageSendFlowTypes';
import { runPreparedChatSendRequest } from '../../chatMessageSendFlowUtils';
import type { PetChatMessageSenderContext } from '../../petChatMessageSendExecution';
import { createConversationChatRuntime } from '../../runController/conversationChatRuntime';
import { orderedGroupTaskSlots, planGroupTask, startGroupTask } from './groupTaskOrchestration';

/**
 * A group-chat request to get something done (12-08, user): the characters sign up by their own
 * wish (groupTaskVolunteer.ts); the keenest does it with her tools, another checks; nobody keen →
 * the old fixed division. Returns false for an ordinary group message.
 */
export async function runGroupTaskRequest(context: PetChatMessageSenderContext, preparedRequest: PreparedChatSendRequest) {
  if (!preparedRequest.isGroupMode) return false;
  const namedSlotId = resolveUserAddressedGroupChatSlot(preparedRequest.outgoingText, preparedRequest.targetSlots, desktopPetChatStore.getState().groupPetAliasesById)?.id ?? null;
  const assignment = await planGroupTask({ config: context.configRef.current, namedSlotId, slots: preparedRequest.targetSlots, text: preparedRequest.outgoingText });
  if (!assignment) return false;
  const ordered = orderedGroupTaskSlots(assignment, preparedRequest.targetSlots);
  if (!ordered.length) return false;
  const end = startGroupTask(assignment, preparedRequest.targetSlots, preparedRequest.outgoingText);
  try {
    await runPreparedChatSendRequest({
      ...context,
      preparedRequest: { ...preparedRequest, targetSlots: ordered },
      runPetResponseTurn: (targetSlot, turnOptions) => (targetSlot.id === assignment.executorId
        ? context.runPetResponseTurn(targetSlot, {
          ...turnOptions,
          conversationTools: createConversationChatRuntime({
            configRef: context.configRef, executeAgentCommand: context.onAgentChatCommand, onUpdateConfig: context.onUpdateConfig, preparedRequest, targetSlot,
          }),
        })
        : context.runPetResponseTurn(targetSlot, turnOptions)),
    });
  } finally {
    end();
  }
  return true;
}

