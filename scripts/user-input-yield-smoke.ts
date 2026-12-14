// 12-09: when she must use the real mouse / keyboard, she waits while the user is using them.
import assert from 'node:assert/strict';
import { isUserUsingInput, MAX_WAIT_MS, noteOwnInput, waitForUserToPause, type UserInputYieldDeps } from '../src/agent/loop/userInputYield';

function fake(opts: { idle: number[]; points: Array<{ x: number; y: number }> }) {
  let clock = 1_000_000;
  let p = 0; let i = 0;
  const deps: UserInputYieldDeps = {
    idleSeconds: async () => opts.idle[Math.min(i++, opts.idle.length - 1)],
    now: () => clock,
    pointer: async () => opts.points[Math.min(p++, opts.points.length - 1)],
    sleep: async (ms) => { clock += ms; },
  };
  return { deps, advance: (ms: number) => { clock += ms; }, get clock() { return clock; } };
}

// The pointer moved during the look: the user is on it.
assert.equal(await isUserUsingInput(fake({ idle: [5], points: [{ x: 1, y: 1 }, { x: 9, y: 1 }] }).deps), true);
// Still pointer, idle for seconds: free.
assert.equal(await isUserUsingInput(fake({ idle: [3], points: [{ x: 1, y: 1 }] }).deps), false);
// Input just now that was not hers (typing): busy.
const typing = fake({ idle: [0], points: [{ x: 1, y: 1 }] });
noteOwnInput(typing.clock - 10_000);
assert.equal(await isUserUsingInput(typing.deps), true);
// Input just now that WAS hers: free.
const hers = fake({ idle: [0], points: [{ x: 1, y: 1 }] });
noteOwnInput(hers.clock);
assert.equal(await isUserUsingInput(hers.deps), false);

// Waits until the user stops, then goes on.
const busyThenFree = fake({ idle: [5], points: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }, { x: 4, y: 1 }] });
const waited = await waitForUserToPause(busyThenFree.deps);
assert.deepEqual(waited, { timedOut: false, waited: true });
// Never stops: gives up after MAX_WAIT_MS and lets the step run.
let n = 0;
const forever = fake({ idle: [5], points: [{ x: 0, y: 0 }] });
forever.deps.pointer = async () => ({ x: n++, y: 0 });
const gaveUp = await waitForUserToPause(forever.deps);
assert.equal(gaveUp.timedOut, true);
assert.ok(MAX_WAIT_MS <= 60_000);
console.log('user input yield smoke passed');
