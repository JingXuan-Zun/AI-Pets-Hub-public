// 12-25, found while checking the way from 0.5.5 to the next version. A small online update brings the
// app's own files only; Electron and the npm modules stay those of the installed exe. So:
// 1. A new or changed npm dependency means that nobody can take the small update any more, and every
//    installed copy downloads the whole package again. That may be right, but it has to be meant.
// 2. import('module') does not find those npm modules from an update's folder (Gemini could not be
//    used in updated copies); require does, bootstrap.cjs sees to it.
// The other way round: what lies in resources/ must be in the full package as well as in the update.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { shellFingerprint } = require('../electron/appUpdateShell.cjs');

/** The dependencies of 0.5.0 to 0.5.5. Changed on purpose: write the new value here and publish a full release. */
const RELEASED_DEPENDENCIES = '3e28426735ae3afd';
assert.equal(
  shellFingerprint(JSON.parse(fs.readFileSync('package.json', 'utf8')), 'x'), `x:${RELEASED_DEPENDENCIES}`,
  'the npm dependencies changed: small online updates end here. Put a small module into electron/vendor instead (like unpdf), or change this value on purpose.',
);

const files = [];
const walk = (folder) => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) { const full = path.join(folder, entry.name); if (entry.isDirectory()) { if (entry.name !== 'vendor') walk(full); } else if (/\.cjs$/u.test(entry.name)) files.push(full); } };
walk('electron');
const bare = files.filter((file) => /\bimport\(\s*['"][^./'"]/u.test(fs.readFileSync(file, 'utf8').replace(/^\s*(?:\/\/|\*).*$/gmu, '')));
assert.deepEqual(bare, [], "import('npm-module') is not found in an online-updated copy: use require");

// What needs no npm module really stands alone, as in an update's folder.
const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-update-'));
fs.cpSync('electron/vendor', path.join(alone, 'electron', 'vendor'), { recursive: true });
fs.mkdirSync(path.join(alone, 'electron', 'computerControl'));
fs.copyFileSync('electron/computerControl/pdfText.cjs', path.join(alone, 'electron', 'computerControl', 'pdfText.cjs'));
await assert.rejects(require(path.join(alone, 'electron', 'computerControl', 'pdfText.cjs')).readPdf(Buffer.from('not a pdf')), /不是正常的 PDF/u, 'its reader is found without node_modules');
fs.rmSync(alone, { force: true, recursive: true });
// The full package brings every folder of resources/ too, not a list somebody has to remember.
const packaging = fs.readFileSync('scripts/dist-win-fresh.mjs', 'utf8');
assert.match(packaging, /cp\(path\.join\(projectRoot, 'resources'\), path\.join\(packagingAppDir, 'resources'\)/u, 'the whole resources folder is packed');
assert.doesNotMatch(packaging, /projectRoot, 'resources', '/u, 'no single folders');
console.log('online update shell smoke ok');
