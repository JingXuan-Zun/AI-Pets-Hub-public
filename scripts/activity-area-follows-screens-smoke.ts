// 12-14 (user): the activity area was spread over two monitors; with only one monitor it stayed two
// screens wide, so the pet wandered off-screen. The area used is now never larger than the
// connected screens, and the saved size is kept so the second monitor brings the wide area back.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampActivityRegionOffsetWithinArea, createActivityBaseCenter, createDragBoundsViewport, fitActivityAreaToScreens, resolveActivityViewport } from '../src/components/pet/petActivityRegionMath';
import { resolveActivityAreaSize } from '../src/activityArea';
import type { PetConfig } from '../src/types';

const left = { id: 'a', isPrimary: true, x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 };
const right = { id: 'b', isPrimary: false, x: 1920, y: 0, width: 1920, height: 1080, scaleFactor: 1 };
const saved = { activityAreaLimitEnabled: true, activityAreaManual: true, activityAreaWidth: 3800, activityAreaHeight: 1000, activityAreaScale: 100 } as PetConfig['settings'];

const usedArea = (displays: typeof left[], scene: { width: number; height: number }) => {
  const viewport = resolveActivityViewport(displays[0], scene, displays as never);
  const bounds = createDragBoundsViewport(viewport, scene);
  const area = fitActivityAreaToScreens(resolveActivityAreaSize(viewport.width, viewport.height, saved), bounds);
  return { area, viewport, bounds };
};

// Two monitors: the window covers both (3840 wide), the saved 3800 is used as is.
const two = usedArea([left, right], { width: 3840, height: 1080 });
assert.deepEqual(two.area, { width: 3800, height: 1000 }, 'two monitors keep the wide area');

// One monitor: the window shrinks to 1920; the area follows.
const one = usedArea([left], { width: 1920, height: 1080 });
assert.deepEqual(one.area, { width: 1920, height: 1000 }, 'one monitor: no wider than that monitor');
// The saved offset from the two-screen layout is pulled back inside.
const offset = clampActivityRegionOffsetWithinArea({ x: 900, y: 0 }, one.area, createActivityBaseCenter(one.viewport), one.bounds);
assert.equal(offset.x, 0, 'area stays on the remaining screen');
// Plugging the second monitor back in: the saved setting still says 3800.
assert.equal(saved.activityAreaWidth, 3800, 'saved size untouched');
assert.deepEqual(usedArea([left, right], { width: 3840, height: 1080 }).area, { width: 3800, height: 1000 }, 'wide area comes back');

// Unknown screen size (startup): nothing is cut.
assert.deepEqual(fitActivityAreaToScreens({ width: 500, height: 400 }, { width: 0, height: 0 }), { width: 500, height: 400 });

// The pet window really uses it.
assert.match(readFileSync('src/components/pet/usePetActivityRegion.ts', 'utf8'), /fitActivityAreaToScreens\(resolveActivityAreaSize\(/u);
console.log('activity-area-follows-screens-smoke passed');
