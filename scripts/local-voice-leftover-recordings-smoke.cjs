const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalVoiceRuntime } = require('../electron/localVoiceRuntime.cjs');
const { removeLeftoverTranscriptionInputs } = require('../electron/localVoiceRuntimeTranscription.cjs');
const { createLocalVoiceRuntimePaths } = require('../electron/localVoiceRuntimePaths.cjs');

const HOUR = 60 * 60 * 1000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-leftovers-'));

function put(dir, name, ageMs) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, 'x');
  const time = new Date(Date.now() - ageMs);
  fs.utimesSync(file, time, time);
  return file;
}

try {
  const logs = [];
  const old = [put(root, 'stt-input-stt-1.wav', HOUR), put(root, 'stt-input-stt-22.wav', 5 * 24 * HOUR)];
  const kept = [
    put(root, 'stt-input-stt-3.wav', 1000), // another copy may be reading it right now
    put(root, 'local_voice_runner.py', HOUR),
    put(root, 'my-stt-input-1.wav', HOUR),
    put(root, 'stt-input-1.wav.txt', HOUR),
  ];
  const folder = path.join(root, 'stt-input-folder.wav');
  fs.mkdirSync(folder);
  fs.utimesSync(folder, new Date(0), new Date(0));

  assert.equal(removeLeftoverTranscriptionInputs({ runtimeRoot: root, writeRuntimeLog: (...entry) => logs.push(entry) }), 2);
  for (const file of old) assert.equal(fs.existsSync(file), false);
  for (const file of [...kept, folder]) assert.equal(fs.existsSync(file), true);
  assert.deepEqual(logs, [['Removed leftover voice recordings', { removedCount: 2 }]]);

  // Nothing to remove, or no folder yet: silent.
  const quiet = () => assert.fail('nothing was removed, so nothing should be logged');
  assert.equal(removeLeftoverTranscriptionInputs({ runtimeRoot: root, writeRuntimeLog: quiet }), 0);
  assert.equal(removeLeftoverTranscriptionInputs({ runtimeRoot: path.join(root, 'missing'), writeRuntimeLog: quiet }), 0);

  // One locked file does not stop the rest.
  const locked = put(root, 'stt-input-a.wav', HOUR);
  const free = put(root, 'stt-input-b.wav', HOUR);
  const fileSystem = { ...fs, unlinkSync: (file) => { if (file === locked) throw new Error('locked'); fs.unlinkSync(file); } };
  assert.equal(removeLeftoverTranscriptionInputs({ runtimeRoot: root, writeRuntimeLog: () => {}, fileSystem }), 1);
  assert.equal(fs.existsSync(free), false);

  // The real runtime does it on start.
  const app = { isPackaged: false, getPath: () => path.join(root, 'user'), getAppPath: () => root };
  const { runtimeRoot } = createLocalVoiceRuntimePaths({ app, projectRoot: root, generatedAudioManifestFile: 'manifest.jsonl' });
  assert.ok(runtimeRoot.startsWith(root), 'the test must stay in its own folder');
  fs.mkdirSync(runtimeRoot, { recursive: true });
  const atStart = put(runtimeRoot, 'stt-input-stt-9.wav', HOUR);
  const runtime = createLocalVoiceRuntime({ app, localVoiceLibrary: { getCatalog: () => ({}) }, log: () => {}, projectRoot: root });
  try {
    assert.equal(fs.existsSync(atStart), false);
  } finally {
    runtime.dispose();
  }
  console.log('leftover voice recordings: old ones removed on start, fresh ones and other files kept');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
