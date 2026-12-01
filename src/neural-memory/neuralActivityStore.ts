import { useSyncExternalStore } from 'react';
import { emptyNeuralActivity, type NeuralActivityState } from './neuralActivity';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';

// Each character's living-brain state (neuralActivity.ts): warm memories and learned links. Kept
// in localStorage beside her graph, shared by the chat, pet and settings windows (same origin);
// clearing it puts her back to plain recall without touching a single memory.

const keyOf = (roleId: string) => `desktop-pet.neural-activity.v1:${roleId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: NeuralActivityState }>();

export function readNeuralActivity(roleId: string): NeuralActivityState {
  try {
    const raw = window.localStorage.getItem(keyOf(roleId));
    const cached = cache.get(roleId);
    if (cached && cached.raw === raw) return cached.value;
    const parsed = raw ? JSON.parse(raw) as Partial<NeuralActivityState> : null;
    const value = parsed && typeof parsed === 'object'
      ? { charges: parsed.charges ?? {}, links: parsed.links ?? {}, ...(parsed.lastDirect && Array.isArray(parsed.lastDirect.ids) ? { lastDirect: parsed.lastDirect } : {}), ...(typeof parsed.lastTurnAt === 'number' ? { lastTurnAt: parsed.lastTurnAt } : {}) }
      : emptyNeuralActivity();
    cache.set(roleId, { raw, value });
    return value;
  } catch {
    return emptyNeuralActivity();
  }
}

export function saveNeuralActivity(roleId: string, state: NeuralActivityState) {
  try {
    const raw = JSON.stringify(state);
    window.localStorage.setItem(keyOf(roleId), raw);
    cache.set(roleId, { raw, value: state });
  } catch {
    // Not remembered: recall still works, just without warmth (said in the log, not silent).
    pushFrontendRuntimeLog('角色记忆', '近期活动没能保存（存储满了或不可用）', { roleId });
  }
  listeners.forEach((listener) => listener());
}

export function clearNeuralActivity(roleId: string) {
  try { window.localStorage.removeItem(keyOf(roleId)); } catch { /* nothing kept */ }
  cache.delete(roleId);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key?.startsWith('desktop-pet.neural-activity.v1:')) listener(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

export function useNeuralActivity(roleId: string) {
  return useSyncExternalStore(subscribe, () => readNeuralActivity(roleId), () => emptyNeuralActivity());
}
