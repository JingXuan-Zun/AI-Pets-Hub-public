// 12-08: a 2D video pet scaled from its shell's bottom edge, but its feet sit above it (transparent
// space below), so resizing lifted or sank the feet and a pet on the bottom edge got a gap under it.
// It now scales from where the feet are.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { videoFeetOriginFraction } from '../src/components/pet/video2dContentBox';

// 640×360 frame in a square 474 shell: the frame is 266.6 high, centred (top at 103.7).
const feet = videoFeetOriginFraction({ box: { bottom: 0.85, left: 0.3, right: 0.7, top: 0.2 }, shellHeight: 474, shellWidth: 474, sourceHeight: 360, sourceWidth: 640 });
assert.ok(feet !== null && Math.abs(feet - (103.67 + 266.63 * 0.85) / 474) < 0.002, String(feet));
// A frame that fills the shell, feet at the very bottom: the old bottom-edge origin.
assert.equal(videoFeetOriginFraction({ box: { bottom: 1, left: 0, right: 1, top: 0 }, shellHeight: 300, shellWidth: 300, sourceHeight: 300, sourceWidth: 300 }), 1);
// Nothing known yet: keep the default.
assert.equal(videoFeetOriginFraction({ box: null, shellHeight: 300, shellWidth: 300, sourceHeight: 300, sourceWidth: 300 }), null);
assert.equal(videoFeetOriginFraction({ box: { bottom: 1, left: 0, right: 1, top: 0 }, shellHeight: 0, shellWidth: 300, sourceHeight: 300, sourceWidth: 300 }), null);

const renderer = fs.readFileSync('src/components/pet/PetVideo2DRenderer.tsx', 'utf8');
assert.match(renderer, /transformOrigin: `50% \$\{\(feetOrigin \* 100\)\.toFixed\(1\)\}%`/u);
console.log('video2d feet origin smoke passed');
