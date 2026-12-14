import { desktopPetShellRuntime } from '../../desktopShellRuntime';

// "你一动她就让" (user, 2026-12-09): when she has to use the real mouse or keyboard (a game, a
// custom-drawn app) and the user is using them right now, she waits until they stop instead of
// fighting over the pointer. The user counts as busy when the pointer moved within a short look,
// or there was input in the last second that was not hers. Gives up waiting after a while (the
// step then runs: she does not hang the task forever).

export const USER_LOOK_MS = 250;
export const OWN_INPUT_GRACE_MS = 1500;
export const MAX_WAIT_MS = 30_000;
const RECHECK_MS = 400;

let lastOwnInputAt = 0;

/** Her own input just happened (so the system's "last input" is hers, not the user's). */
export function noteOwnInput(now = Date.now()) {
  lastOwnInputAt = now;
}

export interface UserInputYieldDeps {
  idleSeconds: () => Promise<number | null>;
  now: () => number;
  pointer: () => Promise<{ x: number; y: number } | null>;
  sleep: (ms: number) => Promise<void>;
}

const defaultDeps: UserInputYieldDeps = {
  idleSeconds: async () => {
    try {
      const value = await window.desktopPetShell?.getSystemIdleSeconds?.();
      return typeof value === 'number' ? value : null;
    } catch {
      return null;
    }
  },
  now: () => Date.now(),
  pointer: async () => {
    try {
      const point = await desktopPetShellRuntime.getCursorScreenPoint();
      return point && typeof point.x === 'number' ? { x: point.x, y: point.y } : null;
    } catch {
      return null;
    }
  },
  sleep: (ms) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); }),
};

/** Is the user using the mouse or keyboard right now (not counting her own input)? */
export async function isUserUsingInput(deps: UserInputYieldDeps = defaultDeps) {
  const before = await deps.pointer();
  await deps.sleep(USER_LOOK_MS);
  const after = await deps.pointer();
  if (before && after && (before.x !== after.x || before.y !== after.y)) return true;
  const idle = await deps.idleSeconds();
  return idle === 0 && deps.now() - lastOwnInputAt > OWN_INPUT_GRACE_MS;
}

/** Waits while the user is using the mouse or keyboard; returns how it went. */
export async function waitForUserToPause(deps: UserInputYieldDeps = defaultDeps) {
  const started = deps.now();
  let waited = false;
  while (await isUserUsingInput(deps)) {
    waited = true;
    if (deps.now() - started >= MAX_WAIT_MS) return { timedOut: true, waited };
    await deps.sleep(RECHECK_MS);
  }
  return { timedOut: false, waited };
}
