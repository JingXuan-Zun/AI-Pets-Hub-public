import { desktopPetChatStore } from '../chatStore';
import { createChatMessageId } from '../components/chat/multiPetChat';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';

// "换大脑" notices (user, 2026-12-08): when a character's own model cannot be reached and her
// words fall back to the global model, the user should know which brain is talking — also on the
// phone. So a plain line goes into her private chat (a normal message, so the phone relay carries
// it too): once when it starts failing, once when it works again; not on every reply in between.

export interface PetModelInfo {
  /** The global model's name (its saved profile, else the model name). */
  globalName: string;
  /** Her own profile's name. */
  ownName: string;
  petId: string;
}

const failing = new Map<string, string>();

export function describeFallbackNotice(info: PetModelInfo) {
  return `【换模型】「${info.ownName}」现在连不上，这会儿先用「${info.globalName}」回复。`;
}

/** failedName: the model that had been failing (she may have been given another one since). */
export function describeRecoveredNotice(info: PetModelInfo, failedName = info.ownName) {
  return failedName === info.ownName ? `【换模型】「${info.ownName}」又能用了，已经换回来。` : `【换模型】现在用「${info.ownName}」回复。`;
}

function post(petId: string, text: string) {
  const messages = desktopPetChatStore.getState().messages;
  const petName = [...messages].reverse().find((message) => message.petId === petId && message.petName)?.petName ?? '';
  desktopPetChatStore.addMessage({ chatMode: 'single', createdAt: Date.now(), id: createChatMessageId(`model-notice-${petId}`), petId, petName, role: 'model', text });
}

/** Her model failed and the global one answers: say so once per failing stretch. Returns whether it posted. */
export function notePetModelFallback(info: PetModelInfo | undefined) {
  if (!info || failing.get(info.petId) === info.ownName) return false;
  failing.set(info.petId, info.ownName);
  pushFrontendRuntimeLog('model', 'her own model unreachable; told the user', { own: info.ownName, petId: info.petId });
  post(info.petId, describeFallbackNotice(info));
  return true;
}

/** Her model answered: if it had been failing, say it is back. Returns whether it posted. */
export function notePetModelWorking(info: PetModelInfo | undefined) {
  const failedName = info ? failing.get(info.petId) : undefined;
  if (!info || failedName === undefined) return false;
  failing.delete(info.petId);
  post(info.petId, describeRecoveredNotice(info, failedName));
  return true;
}

/** Tests only. */
export function resetPetModelHealth() {
  failing.clear();
}
