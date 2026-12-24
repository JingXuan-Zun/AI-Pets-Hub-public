// 12-25: "把屏幕录下来". The file grows while it records, never over another one; at the end an MP4 gets
// the index that players need for its length and for jumping. The video here is made by hand.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pickRecordingFormat } from '../src/screen-recording/screenRecorder';
import { SCREEN_RECORD_CAPABILITIES } from '../src/platform-capabilities/screenRecordCapabilities';
import { listPlatformCapabilities } from '../src/platform-capabilities/platformCapabilityRegistry';

const require = createRequire(import.meta.url);
const { createRecordingFileService } = require('../electron/computerControl/recordingFileService.cjs');
const { finishMp4 } = require('../electron/computerControl/mp4Finish.cjs');

const u32 = (...values: number[]) => { const buffer = Buffer.alloc(values.length * 4); values.forEach((value, index) => buffer.writeUInt32BE(value >>> 0, index * 4)); return buffer; };
const box = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };
const track = (id: number, scale: number) => box('trak', box('tkhd', u32(0, 0, 0, id, 0, 0), Buffer.alloc(60)), box('mdia', box('mdhd', u32(0, 0, 0, scale, 0, 0)), box('hdlr', Buffer.alloc(24)), box('minf', box('vmhd', Buffer.alloc(12)), box('stbl', box('stsd', u32(0, 1), Buffer.from('codec-setup')), box('stts', u32(0, 0))))));
/** A fragment: per track its id, its time, its samples (duration, size); the first sample is a key frame. */
function fragment(at: number, tracks: { id: number; samples: [number, number][]; time: number }[]) {
  const build = (dataStart: number) => {
    let offset = dataStart;
    return box('moof', box('mfhd', u32(0, 1)), ...tracks.map(({ id, samples, time }) => {
      const run = box('trun', u32(0x000305, samples.length, offset, 0x02000000), ...samples.map(([duration, size]) => u32(duration, size)));
      offset += samples.reduce((sum, [, size]) => sum + size, 0);
      return box('traf', box('tfhd', u32(0x020020, id, 0x01010000)), box('tfdt', u32(0, time)), run);
    }));
  };
  const length = build(0).length;
  const media = Buffer.concat(tracks.map(({ id, samples }) => Buffer.alloc(samples.reduce((sum, [, size]) => sum + size, 0), id)));
  void at;
  return Buffer.concat([build(length + 8), box('mdat', media)]);
}
const recorded = Buffer.concat([
  box('ftyp', Buffer.from('isom0000')),
  box('moov', box('mvhd', u32(0, 0, 0, 1000, 0), Buffer.alloc(80)), track(1, 1000), track(2, 48000), box('mvex', box('trex', u32(0, 1, 1, 0, 0, 0)), box('trex', u32(0, 2, 1, 0, 0, 0)))),
  fragment(0, [{ id: 1, samples: [[33, 100], [33, 50]], time: 0 }, { id: 2, samples: [[1024, 10]], time: 4800 }]),
  // Nothing moved for a while: the next picture comes 434 ms later than the last one said.
  fragment(0, [{ id: 1, samples: [[33, 70]], time: 500 }, { id: 2, samples: [[1024, 12], [1024, 14]], time: 5824 }]),
]);

const folder = mkdtempSync(path.join(tmpdir(), 'pet-recording-'));
const file = path.join(folder, 'a.mp4');
writeFileSync(file, recorded);
assert.equal(await finishMp4(file), true);
const done = readFileSync(file);
const list = (buffer: Buffer) => { const found: { at: number; body: Buffer; type: string }[] = []; for (let at = 0; at + 8 <= buffer.length;) { const size = buffer.readUInt32BE(at); found.push({ at, body: buffer.subarray(at + 8, at + size), type: buffer.toString('latin1', at + 4, at + 8) }); at += size; } return found; };
assert.deepEqual(list(done).map((item) => item.type), ['ftyp', 'free', 'free', 'mdat', 'free', 'mdat', 'moov'], 'an ordinary file: one index, no fragments');
const inside = (buffer: Buffer, ...names: string[]) => names.reduce((body, name) => list(body).find((item) => item.type === name)!.body, buffer);
const moov = inside(done, 'moov');
const [picture, sound] = list(moov).filter((item) => item.type === 'trak').map((item) => item.body);
assert.equal(inside(moov, 'mvhd').readUInt32BE(16), 533, 'the length');
const samples = inside(picture, 'mdia', 'minf', 'stbl');
assert.deepEqual([...Array(5)].map((_, index) => inside(samples, 'stts').readUInt32BE(4 + index * 4)), [3, 1, 33, 1, 467], 'the picture stands still until the next one');
assert.deepEqual([...Array(3)].map((_, index) => inside(samples, 'stss').readUInt32BE(4 + index * 4)), [2, 1, 3], 'where one can jump to');
const chunks = [0, 1].map((index) => Number(inside(samples, 'co64').readBigUInt64BE(8 + index * 8)));
assert.deepEqual(chunks.map((at, index) => [...new Set(done.subarray(at, at + [150, 70][index]))]), [[1], [1]], 'points at the picture data');
const soundAt = Number(inside(sound, 'mdia', 'minf', 'stbl', 'co64').readBigUInt64BE(8));
assert.deepEqual([...new Set(done.subarray(soundAt, soundAt + 10))], [2]);
assert.equal(inside(sound, 'edts', 'elst').readUInt32BE(8), 100, 'sound that began 100 ms later stays in step');
assert.equal(inside(samples, 'stsd').subarray(8).toString(), 'codec-setup');

const broken = path.join(folder, 'broken.mp4');
writeFileSync(broken, recorded.subarray(0, recorded.length - 20));
assert.equal(await finishMp4(broken), false);
assert.deepEqual(readFileSync(broken), recorded.subarray(0, recorded.length - 20), 'an unexpected file stays as it was');

// --- the file while recording
const videos = path.join(folder, 'videos');
require('node:fs').mkdirSync(videos);
const service = createRecordingFileService({ app: { getPath: () => videos }, now: () => new Date(2026, 11, 25, 1, 2, 3) });
const first = await service({ action: 'start', extension: 'mp4' });
assert.equal((await service({ action: 'start', extension: 'mp4' })).ok, false, 'one at a time');
assert.equal((await service({ action: 'append', id: 'other', piece: new Uint8Array([1]) })).ok, false);
assert.equal((await service({ action: 'append', id: first.id, piece: new Uint8Array(recorded) })).ok, true);
assert.deepEqual(readdirSync(videos), ['录屏 2026-12-25 010203.mp4.part']);
const saved = await service({ action: 'finish', id: first.id });
assert.equal(path.basename(saved.path), '录屏 2026-12-25 010203.mp4');
assert.equal(list(readFileSync(saved.path)).at(-1)!.type, 'moov');
const second = await service({ action: 'start', extension: 'mp4' });
assert.equal(path.basename(second.path), '录屏 2026-12-25 010203 (2).mp4', 'never over a file');
assert.equal((await service({ action: 'finish', id: second.id })).ok, false);
assert.equal(readdirSync(videos).length, 1, 'an empty recording leaves nothing');
rmSync(folder, { force: true, recursive: true });

// --- her side
const record = SCREEN_RECORD_CAPABILITIES[0];
assert.equal(record.confirmWhen!({ action: 'start' }, '把屏幕录下来'), false);
assert.equal(record.confirmWhen!({ action: 'start' }, '今天天气怎么样'), true, 'not on her own idea');
assert.match((await record.run({} as never, { action: 'stop' })).text, /没有在录屏/u);
assert.match(pickRecordingFormat((type) => type.startsWith('video/webm')), /webm/u);
assert.ok(listPlatformCapabilities().some((item) => item.id === 'screen.record'));
console.log('screen recording smoke ok');
