// 12-08: a 2D video pet stopped far from the right edge of its area, more so when enlarged. Its
// frame could not be read (cross-origin "tainted" canvas), so the character box measurement failed
// silently and the whole wide, mostly transparent frame was used. Both halves must stay in place:
// the local file protocol answers with CORS, and the <video> is loaded as CORS.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const protocol = fs.readFileSync('electron/localModelProtocol.cjs', 'utf8');
assert.match(protocol, /headers\.set\('Access-Control-Allow-Origin', '\*'\)/u);
const renderer = fs.readFileSync('src/components/pet/PetVideo2DRenderer.tsx', 'utf8');
assert.match(renderer, /crossOrigin="anonymous"/u);
const contentBox = fs.readFileSync('src/components/pet/video2dContentBox.ts', 'utf8');
assert.match(contentBox, /console\.warn\('\[video2d\] cannot read the video frame/u, 'an unreadable frame is reported, not silent');
console.log('video2d readable frame smoke passed');
