import { looksLikeActionRequest } from '../../../../agent/conversation/conversationToolStream';
import { desktopPetChatStore } from '../../../../chatStore';
import { pushFrontendRuntimeLog } from '../../../../frontendRuntimeLogger';
import type { PetConfig } from '../../../../types';
import { createChatMessageId } from '../../multiPetChat';
import { assignGroupTask, buildVolunteerPrompt, describeGroupTaskRole, parseVolunteers, type GroupTaskAssignment } from './groupTaskVolunteer';

// Runs the group-task sign-up (groupTaskVolunteer.ts) around one group-chat request: asks who
// wants it, shows their sign-up lines, gives each speaker her part for this round, and says who
// alone gets the tools. Her part reaches her reply through groupTaskNoteFor (chatResponseTurnUtils).

const VOLUNTEER_TIMEOUT_MS = 20_000;
const notes = new Map<string, string>();

/** Her part in the group task now running (empty when none). */
export function groupTaskNoteFor(petId: string) {
  return notes.get(petId) ?? '';
}

interface Slot { id: string; personality: { name: string; systemInstruction?: string; traits?: string[] } }

/**
 * The parts for this request, or null for an ordinary group message: not in a group, fewer than
 * two characters, one of them named (she does it, as before), or not a request to do something.
 */
export async function planGroupTask(options: { config: PetConfig; namedSlotId: string | null; slots: Slot[]; text: string }): Promise<GroupTaskAssignment | null> {
  const { config, namedSlotId, slots, text } = options;
  if (slots.length < 2 || namedSlotId || !looksLikeActionRequest(text)) return null;
  const members = slots.map((slot) => ({ id: slot.id, name: slot.personality.name, persona: [(slot.personality.traits ?? []).join('、'), slot.personality.systemInstruction ?? ''].filter(Boolean).join('\n') }));
  let volunteers = null;
  try {
    const prompt = buildVolunteerPrompt(text, members);
    const { getConfiguredCognitionResponse } = await import('../../../../services/geminiService');
    const raw = await getConfiguredCognitionResponse(prompt.payload, prompt.systemInstruction, config.settings, {
      allowReasoningContentFallback: true, maxTokensOverride: 1200, task: 'understanding', timeoutMs: VOLUNTEER_TIMEOUT_MS,
    });
    const parsed = parseVolunteers(String(raw ?? ''), members);
    if (parsed && !parsed.isTask) return null;
    volunteers = parsed?.volunteers ?? null;
  } catch (error) {
    pushFrontendRuntimeLog('群聊分工', '报名判断失败，按固定分工', { reason: error instanceof Error ? error.message : String(error) });
  }
  const assignment = assignGroupTask(members.map((member) => member.id), volunteers);
  if (assignment) {
    pushFrontendRuntimeLog('群聊分工', assignment.by === 'volunteers' ? '按报名分工' : '没人报名，按固定分工', {
      executor: assignment.executorId,
      turns: assignment.turns.map((turn) => `${turn.petId}:${turn.roles.join('+')}`).join(' '),
      willing: assignment.volunteers.map((volunteer) => `${volunteer.petId}:${volunteer.willing}${volunteer.part}`).join(' '),
    });
  }
  return assignment;
}

/** Shows the sign-up lines (keenest first) and gives each speaker her part; returns the cleanup. */
export function startGroupTask(assignment: GroupTaskAssignment, slots: Slot[], task: string) {
  const nameOf = (petId: string) => slots.find((slot) => slot.id === petId)?.personality.name ?? '';
  [...assignment.volunteers].filter((volunteer) => volunteer.line).sort((a, b) => b.willing - a.willing).forEach((volunteer) => {
    desktopPetChatStore.addMessage({ chatMode: 'group', createdAt: Date.now(), id: createChatMessageId(`group-signup-${volunteer.petId}`), petId: volunteer.petId, petName: nameOf(volunteer.petId), role: 'model', text: volunteer.line });
  });
  for (const turn of assignment.turns) notes.set(turn.petId, describeGroupTaskRole({ executorName: nameOf(assignment.executorId), roles: turn.roles, task }));
  return () => { for (const turn of assignment.turns) notes.delete(turn.petId); };
}

/** The speakers for this round, in the order of their parts. */
export function orderedGroupTaskSlots<T extends { id: string }>(assignment: GroupTaskAssignment, slots: T[]) {
  return assignment.turns.map((turn) => slots.find((slot) => slot.id === turn.petId)).filter((slot): slot is T => Boolean(slot));
}
