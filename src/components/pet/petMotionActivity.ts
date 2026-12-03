// Whether any pet is moving right now (walking, a companion roaming, being dragged), 2026-12-02.
//
// The pet window covers every screen and is transparent; drawing its models at the screen's full
// rate (165 Hz here) kept the GPU so busy that every other window waited on it — settings sliders
// and panels ran at ~22 fps. The user chose: while the pets stand still they draw at most 60 fps,
// while one moves they draw at the full rate (smooth movement on high-refresh screens).

/** Below this a still pet is not drawn again (≈60 fps). */
export const PET_IDLE_FRAME_MS = 1000 / 60;
/** After the last movement the pets keep the full rate this long (end of a step, a landing). */
const MOVING_HOLD_MS = 500;

let moving = false;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(moving: boolean) => void>();

function setMoving(next: boolean) {
  if (moving === next) return;
  moving = next;
  listeners.forEach((listener) => listener(moving));
}

/** A pet moved this frame. Cheap: call it on every movement step. */
export function notePetMotion() {
  setMoving(true);
  if (holdTimer !== null) clearTimeout(holdTimer);
  holdTimer = setTimeout(() => {
    holdTimer = null;
    setMoving(false);
  }, MOVING_HOLD_MS);
}

export function isPetMoving() {
  return moving;
}

/** Called with true when a pet starts moving and false when all stand still again. */
export function subscribePetMotion(listener: (moving: boolean) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
