import { useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import type { PetConfig } from './types';

// The newest pet config in this window, including a change not rendered yet (2026-12-15).
// A change is a whole new config built on "the current one". Background work (memory upkeep,
// dreaming, auto-remember, reminders) and the window bridge used to read the last RENDERED config:
// a change arriving before the re-render was built on the old one and undid what came in just
// before it (found by scripts/benchmark/switch-bench.cjs: 8 of 50 two-window changes lost).
// usePetRuntimeConfigController registers where the newest config is; useLiveConfigRef gives
// background code a ref that always reads it.

let source: (() => PetConfig) | null = null;

export function registerLatestPetConfigSource(read: () => PetConfig) {
  source = read;
  return () => { if (source === read) source = null; };
}

export function readLatestPetConfig(): PetConfig | null {
  return source?.() ?? null;
}

/**
 * A config ref for background code. Reading gives the newest config. Assigning still works (code
 * that sets `configRef.current = next` right after handing `next` in): the assigned value is read
 * back until any newer config arrives.
 */
export function useLiveConfigRef(config: PetConfig): MutableRefObject<PetConfig> {
  const rendered = useRef(config);
  const assigned = useRef<{ value: PetConfig; over: PetConfig } | null>(null);
  // Before passive effects (movement and stats ticks read it right after a render).
  useLayoutEffect(() => {
    rendered.current = config;
    assigned.current = null;
  }, [config]);
  return useMemo(() => {
    const newest = () => readLatestPetConfig() ?? rendered.current;
    return {
      get current() {
        const latest = newest();
        const set = assigned.current;
        return set && set.over === latest ? set.value : latest;
      },
      set current(value: PetConfig) {
        assigned.current = { over: newest(), value };
      },
    };
  }, []);
}
