const fs = require('fs');

// The recorder writes an MP4 in fragments (so what is written is never lost). Such a file plays, but
// many players show no length and cannot jump in it. This writes the usual index once at the end:
// the picture and sound stay where they are, the index is added behind them, and the fragment
// headers become empty boxes. Anything unexpected in the file: it stays as it was.

const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8, 0); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
const full = (type, version, flags, ...parts) => box(type, u32(version * 0x1000000 + flags), ...parts);
const u32 = (...values) => { const buffer = Buffer.alloc(values.length * 4); values.forEach((value, index) => buffer.writeUInt32BE(value >>> 0, index * 4)); return buffer; };
const u64 = (value) => { const buffer = Buffer.alloc(8); buffer.writeBigUInt64BE(BigInt(Math.round(value))); return buffer; };
const number64 = (buffer, at) => Number(buffer.readBigUInt64BE(at));

function* boxes(buffer, start = 0, end = buffer.length) {
  for (let at = start; at + 8 <= end;) {
    const size = buffer.readUInt32BE(at) || end - at;
    if (size < 8 || at + size > end) throw new Error('unexpected box');
    yield { body: buffer.subarray(at + 8, at + size), type: buffer.toString('latin1', at + 4, at + 8), whole: buffer.subarray(at, at + size) };
    at += size;
  }
}
const child = (buffer, type) => { for (const item of boxes(buffer)) if (item.type === type) return item; return null; };
const need = (buffer, type) => child(buffer, type) ?? (() => { throw new Error(`no ${type}`); })();

async function topLevel(file, size) {
  const found = [];
  const head = Buffer.alloc(16);
  for (let at = 0; at + 8 <= size;) {
    await file.read(head, 0, 16, at);
    const short = head.readUInt32BE(0);
    const length = short === 1 ? number64(head, 8) : short || size - at;
    if (length < 8 || at + length > size) throw new Error('unexpected end');
    found.push({ at, length, type: head.toString('latin1', 4, 8) });
    at += length;
  }
  return found;
}

/** The samples of one fragment of one track, added to that track. */
function readFragment(traf, moofAt, tracks) {
  const tfhd = need(traf, 'tfhd').body;
  const flags = tfhd.readUInt32BE(0) & 0xffffff;
  const track = tracks.get(tfhd.readUInt32BE(4));
  if (!track) throw new Error('unknown track');
  let at = 8;
  const next = () => { at += 4; return tfhd.readUInt32BE(at - 4); };
  let offset = moofAt;
  if (flags & 0x1) { offset = number64(tfhd, at); at += 8; }
  if (flags & 0x2) next();
  const duration = flags & 0x8 ? next() : track.defaults.duration;
  const size = flags & 0x10 ? next() : track.defaults.size;
  const sampleFlags = flags & 0x20 ? next() : track.defaults.flags;
  const tfdt = child(traf, 'tfdt')?.body;
  if (tfdt) {
    const time = tfdt[0] ? number64(tfdt, 4) : tfdt.readUInt32BE(4);
    track.start ??= time;
    // A gap (nothing on the screen moved): the last picture stays until the next one.
    if (track.samples.length && time > track.time) track.samples.at(-1).duration += time - track.time;
    track.time = Math.max(track.time ?? time, time);
  } else { track.start ??= 0; track.time ??= 0; }
  let position = offset;
  for (const { body: trun, type } of boxes(traf)) {
    if (type !== 'trun') continue;
    const runFlags = trun.readUInt32BE(0) & 0xffffff;
    const signed = trun[0] === 1;
    const count = trun.readUInt32BE(4);
    let cursor = 8;
    const read = () => { cursor += 4; return trun.readUInt32BE(cursor - 4); };
    if (runFlags & 0x1) { position = offset + trun.readInt32BE(cursor); cursor += 4; }
    const firstFlags = runFlags & 0x4 ? read() : null;
    if (count) track.chunks.push({ at: position, count });
    for (let index = 0; index < count; index += 1) {
      const sample = { duration: runFlags & 0x100 ? read() : duration, size: runFlags & 0x200 ? read() : size, sync: true, shift: 0 };
      const own = runFlags & 0x400 ? read() : index === 0 && firstFlags !== null ? firstFlags : sampleFlags;
      sample.sync = (own & 0x10000) === 0;
      if (runFlags & 0x800) { sample.shift = signed ? trun.readInt32BE(cursor) : trun.readUInt32BE(cursor); cursor += 4; }
      track.samples.push(sample);
      track.time += sample.duration;
      position += sample.size;
    }
  }
}

/** Equal neighbours as (how many, value). */
function runs(values) {
  const found = [];
  for (const value of values) if (found.length && found.at(-1)[1] === value) found.at(-1)[0] += 1; else found.push([1, value]);
  return found;
}

function sampleTable(stsd, { chunks, samples }) {
  const table = (entries) => u32(entries.length, ...entries.flat());
  const perChunk = [];
  chunks.forEach((chunk, index) => { if (!perChunk.length || perChunk.at(-1)[1] !== chunk.count) perChunk.push([index + 1, chunk.count, 1]); });
  const syncs = samples.flatMap((sample, index) => (sample.sync ? [index + 1] : []));
  return box('stbl', stsd,
    full('stts', 0, 0, table(runs(samples.map((sample) => sample.duration)))),
    ...(samples.some((sample) => sample.shift) ? [full('ctts', 1, 0, table(runs(samples.map((sample) => sample.shift))))] : []),
    ...(syncs.length < samples.length ? [full('stss', 0, 0, Buffer.concat([u32(syncs.length), ...chunked(syncs)]))] : []),
    full('stsc', 0, 0, table(perChunk)),
    full('stsz', 0, 0, Buffer.concat([u32(0, samples.length), ...chunked(samples.map((sample) => sample.size))])),
    full('co64', 0, 0, Buffer.concat([u32(chunks.length), ...chunks.map((chunk) => u64(chunk.at))])));
}
/** A long list as a few buffers: a function takes only so many arguments. */
function chunked(values) {
  const parts = [];
  for (let at = 0; at < values.length; at += 10_000) parts.push(u32(...values.slice(at, at + 10_000)));
  return parts;
}

/** A header box with its length filled in; `at32` / `at64`: where it stands in version 0 / 1. */
function withDuration(item, value, at32, at64) {
  const copy = Buffer.from(item.whole);
  if (copy[8] === 1) copy.writeBigUInt64BE(BigInt(Math.round(value)), 8 + at64); else copy.writeUInt32BE(Math.min(0xffffffff, Math.round(value)), 8 + at32);
  return copy;
}

function buildIndex(moov, tracks) {
  const mvhd = need(moov, 'mvhd');
  const movieScale = mvhd.body.readUInt32BE(mvhd.body[0] === 1 ? 20 : 12);
  const begins = [...tracks.values()].filter((track) => track.samples.length).map((track) => track.start / track.scale);
  const begin = Math.min(...begins);
  let longest = 0;
  const parts = [];
  for (const { body, type } of boxes(moov)) {
    if (type !== 'trak') continue;
    const tkhd = need(body, 'tkhd');
    const track = tracks.get(tkhd.body.readUInt32BE(tkhd.body[0] === 1 ? 20 : 12));
    if (!track?.samples.length) continue;
    const mdia = need(body, 'mdia').body;
    const minf = need(mdia, 'minf').body;
    const length = track.samples.reduce((sum, sample) => sum + sample.duration, 0);
    const delay = Math.round((track.start / track.scale - begin) * movieScale);
    const shown = Math.round((length / track.scale) * movieScale);
    longest = Math.max(longest, delay + shown);
    parts.push(box('trak',
      withDuration(tkhd, delay + shown, 20, 28),
      // Sound that began a little later than the picture stays in step with it.
      ...(delay > 0 ? [box('edts', full('elst', 0, 0, u32(2, delay, 0xffffffff, 0x10000, shown, 0, 0x10000)))] : []),
      box('mdia', withDuration(need(mdia, 'mdhd'), length, 16, 24), need(mdia, 'hdlr').whole,
        box('minf', ...[...boxes(minf)].filter((item) => item.type !== 'stbl').map((item) => item.whole), sampleTable(need(need(minf, 'stbl').body, 'stsd').whole, track)))));
  }
  if (!parts.length) throw new Error('nothing recorded');
  return box('moov', withDuration(mvhd, longest, 16, 24), ...parts);
}

/** true when the file now has its index; false when it was left as it is. */
async function finishMp4(path) {
  const file = await fs.promises.open(path, 'r+');
  try {
    const { size } = await file.stat();
    const items = await topLevel(file, size);
    const load = async (item) => { const buffer = Buffer.alloc(item.length - 8); await file.read(buffer, 0, buffer.length, item.at + 8); return buffer; };
    const old = items.find((item) => item.type === 'moov');
    const fragments = items.filter((item) => item.type === 'moof');
    if (!old || !fragments.length) return false;
    const moov = await load(old);
    const defaults = new Map([...boxes(need(moov, 'mvex').body)].filter((item) => item.type === 'trex').map(({ body }) => [body.readUInt32BE(4), { duration: body.readUInt32BE(12), flags: body.readUInt32BE(20), size: body.readUInt32BE(16) }]));
    const tracks = new Map();
    for (const { body, type } of boxes(moov)) {
      if (type !== 'trak') continue;
      const tkhd = need(body, 'tkhd').body;
      const mdhd = need(need(body, 'mdia').body, 'mdhd').body;
      const id = tkhd.readUInt32BE(tkhd[0] === 1 ? 20 : 12);
      tracks.set(id, { chunks: [], defaults: defaults.get(id) ?? { duration: 0, flags: 0, size: 0 }, samples: [], scale: mdhd.readUInt32BE(mdhd[0] === 1 ? 20 : 12) });
    }
    for (const fragment of fragments) for (const { body, type } of boxes(await load(fragment))) if (type === 'traf') readFragment(body, fragment.at, tracks);
    const index = buildIndex(moov, tracks);
    // First the new index, then the old headers go: stopped in between, the file still plays.
    await file.write(index, 0, index.length, size);
    for (const item of items) if (!['ftyp', 'mdat', 'free', 'skip'].includes(item.type)) await file.write(Buffer.from('free', 'latin1'), 0, 4, item.at + 4);
    return true;
  } catch {
    return false;
  } finally {
    await file.close();
  }
}

module.exports = { finishMp4 };
