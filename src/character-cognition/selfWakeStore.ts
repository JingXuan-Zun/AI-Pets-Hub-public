import { useSyncExternalStore } from 'react';
import type { SelfWakeState } from './selfWakeRules';

// Each character's own wake time and notebook (selfWakeRules). Kept apart from her mood and
// concerns, so rebuilding those from her persona never wipes her notebook. localStorage, shared
// by the pet, chat and settings windows like the cognition store.

const STORAGE_KEY = 'desktop-pet.self-wake.v1';
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Record<string, SelfWakeState> } = { raw: null, value: {} };

function readAll(): Record<string, SelfWakeState> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cache.raw) return cache.value;
    const parsed = raw ? JSON.parse(raw) as unknown : {};
    const value = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, SelfWakeState> : {};
    cache = { raw, value };
    return value;
  } catch {
    return {};
  }
}

export function readSelfWake(roleId: string): SelfWakeState | null {
  const state = readAll()[roleId];
  return state && typeof state.nextWakeAt === 'number' ? { ...state, notebook: state.notebook ?? [], wakes: state.wakes ?? [] } : null;
}

export function saveSelfWake(state: SelfWakeState) {
  const next = { ...readAll(), [state.roleId]: state };
  try {
    const raw = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, raw);
    cache = { raw, value: next };
  } catch {
    // Storage unavailable: she keeps her plan for this session only.
    cache = { raw: cache.raw, value: next };
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY) listener(); };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useSelfWakeMap() {
  return useSyncExternalStore(subscribe, readAll, () => ({}));
}
