// Every release also ships its own full package (user, 12-02), so installs come with different
// versions. A hot update is zipped for each recorded full package and the app picks the one made
// for it; older apps keep reading the original `base` / `zip`.
import asar from '@electron/asar';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const require = createRequire(import.meta.url);
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createAppUpdateService, describeVersions, hotZipFor } = require(path.join(project, 'electron', 'appUpdateService.cjs'));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'app-update-multi-base-'));
const checkout = path.join(work, 'checkout');
const write = (relative, text) => {
  fs.mkdirSync(path.dirname(path.join(checkout, relative)), { recursive: true });
  fs.writeFileSync(path.join(checkout, relative), text);
};
const pkg = (version) => JSON.stringify({ dependencies: { fflate: '^0.8.2' }, main: 'electron/bootstrap.cjs', name: 'pet', version });
const electronVersion = process.versions.electron ?? '45.0.0';

/** A full package of what the checkout holds now: its app folder and app.asar. */
async function fullPackage(label) {
  const appDir = path.join(work, `app-${label}`);
  fs.mkdirSync(appDir);
  for (const item of ['package.json', 'dist', 'electron', 'resources']) fs.cpSync(path.join(checkout, item), path.join(appDir, item), { recursive: true });
  const asarPath = path.join(work, `app-${label}.asar`);
  await asar.createPackage(appDir, asarPath);
  return { appDir, asarPath };
}

try {
  // 0.5.0: the old base most installs came with.
  write('package.json', pkg('0.5.0'));
  write('node_modules/electron/package.json', JSON.stringify({ version: electronVersion }));
  write('dist/index.html', '<html>0.5.0</html>');
  write('dist/assets/brain.js', '// brain 0.5.0');
  write('dist/assets/big-model.bin', 'unchanged asset '.repeat(1000));
  write('electron/main.cjs', '// main 0.5.0');
  write('resources/readme.txt', 'resources');
  const v050 = await fullPackage('050');

  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyPath = path.join(work, 'key.pem');
  fs.writeFileSync(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const publicPem = publicKey.export({ format: 'pem', type: 'spki' });
  const run = (...args) => execFileSync(process.execPath, [path.join(project, 'scripts', 'build-app-update.mjs'), ...args, '--key', keyPath], { cwd: checkout, encoding: 'utf8' });
  run('--full', '--asar', v050.asarPath, '--notes', '0.5.0');

  // 0.5.3: hot for 0.5.0 installs, and its own full package for new users (recorded as a base).
  write('package.json', pkg('0.5.3'));
  write('dist/index.html', '<html>0.5.3</html>');
  write('dist/assets/brain.js', '// brain 0.5.3');
  const v053 = await fullPackage('053');
  const log053 = run('--hot', '--base', '0.5.0', '--record-asar', v053.asarPath, '--notes', '0.5.3');
  assert.match(log053, /files-0\.5\.3\.json: \d+ files in this version's full package/u);
  const out = path.join(checkout, 'release', 'app-update');
  assert.ok(!fs.existsSync(path.join(out, 'app-update-0.5.3-from-0.5.3.zip')), 'no zip for its own full package');

  // 0.5.4: one more file changes — zipped for 0.5.0 installs and for 0.5.3 full installs.
  write('package.json', pkg('0.5.4'));
  write('electron/main.cjs', '// main 0.5.4');
  const log054 = run('--hot', '--base', '0.5.0', '--notes', '0.5.4');
  assert.match(log054, /app-update-0\.5\.4\.zip: 4 of 6 files changed/u, 'for 0.5.0: everything since 0.5.0');
  assert.match(log054, /app-update-0\.5\.4-from-0\.5\.3\.zip: 2 of 6 files changed/u, 'for 0.5.3: only what changed since 0.5.3');
  const fromNewer = unzipSync(fs.readFileSync(path.join(out, 'app-update-0.5.4-from-0.5.3.zip')));
  assert.deepEqual(Object.keys(fromNewer).sort(), ['electron/main.cjs', 'package.json']);

  const latest = JSON.parse(fs.readFileSync(path.join(out, 'latest.json'), 'utf8'));
  const entry054 = JSON.parse(latest.payload).versions.find((item) => item.version === '0.5.4');
  // What older apps read is unchanged.
  assert.equal(entry054.base, '0.5.0');
  assert.equal(entry054.zip.name, 'app-update-0.5.4.zip');
  assert.equal(entry054.bases.length, 1);
  assert.equal(entry054.bases[0].base, '0.5.3');
  assert.match(entry054.bases[0].zip.urls[0], /\/updates\/app-update-0\.5\.4-from-0\.5\.3\.zip$/u);

  // The app picks the zip made for it.
  const shell = entry054.shell;
  assert.equal(hotZipFor(entry054, '0.5.0', shell).name, 'app-update-0.5.4.zip');
  assert.equal(hotZipFor(entry054, '0.5.3', shell).name, 'app-update-0.5.4-from-0.5.3.zip');
  assert.equal(hotZipFor(entry054, '0.5.1', shell), null, 'a version that never had a full package');
  assert.equal(hotZipFor(entry054, '0.5.3', 'other-shell'), null, 'another Electron / dependencies');
  const rows = (builtInVersion) => describeVersions(JSON.parse(latest.payload).versions, { builtInVersion, current: builtInVersion, next: builtInVersion, shell }).map((row) => [row.version, row.action]);
  assert.deepEqual(rows('0.5.3').slice(0, 2), [['0.5.4', 'download'], ['0.5.3', 'current']], 'a 0.5.3 full install takes 0.5.4 as a small update');
  assert.deepEqual(rows('0.5.0').slice(0, 2), [['0.5.4', 'download'], ['0.5.3', 'download']], 'a 0.5.0 install too');

  // End to end on a 0.5.3 full install: downloads only its zip and puts 0.5.4 together.
  const userData = path.join(work, 'user-data-053');
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    if (url === 'mem://latest') return { json: async () => latest, ok: true, status: 200 };
    const name = url.split('/').pop();
    if (fs.existsSync(path.join(out, name))) {
      const bytes = fs.readFileSync(path.join(out, name));
      return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), ok: true, status: 200 };
    }
    return { ok: false, status: 404 };
  };
  globalThis.__appUpdateBoot = { builtIn: true, version: '0.5.3' };
  const service = createAppUpdateService({ app: { getAppPath: () => v053.appDir, getPath: () => userData, getVersion: () => '0.5.3' }, electronVersion, fetchImpl, publicKey: publicPem, sources: ['mem://latest'] });
  await service.check();
  const done = await service.download('0.5.4');
  assert.equal(done.ok, true, done.error);
  assert.ok(requested.some((url) => url.endsWith('app-update-0.5.4-from-0.5.3.zip')) && !requested.some((url) => url.endsWith('app-update-0.5.4.zip')), 'only the zip made for 0.5.3');
  const folder = path.join(userData, 'app-updates', 'v0.5.4');
  assert.equal(fs.readFileSync(path.join(folder, 'electron', 'main.cjs'), 'utf8'), '// main 0.5.4');
  assert.equal(fs.readFileSync(path.join(folder, 'dist', 'index.html'), 'utf8'), '<html>0.5.3</html>', 'unchanged since 0.5.3: from the install');

  console.log('app update multi-base smoke ok');
} finally {
  fs.rmSync(work, { force: true, recursive: true });
}
