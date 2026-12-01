// DeepSeek Harness plugins in our market (11-21), against a fake npm + jsDelivr: the scheduled
// refresh classifies packages (pure skills / skills with dsh code / dsh only), the catalog and a
// package's skills are served, a skill is packed into our plugin zip (text files only, plugin.json
// that our rules accept) with a sha256 that matches the download; dsh-only and unknown packages
// are refused; nothing outside the catalog is fetched.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { classifyDshPackage, patchPluginNames, skillFolders } from '../services/plugin-market/dsh.mjs';
import { createPluginMarketWorker } from '../services/plugin-market/worker.mjs';

const require = createRequire(import.meta.url);
const { unzipSync, strFromU8 } = require('fflate');
const { readPluginZip } = require('../electron/pluginZipRules.cjs');

let checks = 0;
const check = (condition, label) => { assert.ok(condition, label); checks += 1; };

// Pure helpers.
check(skillFolders(['skills/a/SKILL.md', 'skills/b/SKILL.md', 'node_modules/x/SKILL.md', 'test/SKILL.md', 'README.md']).join() === 'skills/a,skills/b', 'skill folders, not node_modules or tests');
check(patchPluginNames("- insert:\n    - id: x\n      name: '@deepseek-ai/dsh-skill-filesystem'\n      config: {}\n").join() === '@deepseek-ai/dsh-skill-filesystem', 'patch rows read');
check(classifyDshPackage({ paths: ['skills/a/SKILL.md'], patchText: "- insert:\n  - name: '@deepseek-ai/dsh-skill-filesystem'" }).kind === 'skills', 'only the standard skill loader = skills stand alone');
check(classifyDshPackage({ paths: ['skills/a/SKILL.md', 'lib/index.js'], patchText: '- insert:\n  - name: dsh-claude-design' }).kind === 'skills-partial', 'skills plus its own code = partial');
check(classifyDshPackage({ paths: ['lib/index.js'], patchText: '' }).kind === 'dsh-only', 'no skills = dsh only');

// Fake npm + jsDelivr.
const packages = {
  'dsh-pure-skills': {
    meta: { dsh: { bundle: { patch: './cordis.patch.yml' } }, homepage: 'https://example.com/pure' },
    files: {
      'cordis.patch.yml': "- insert:\n    - id: pure\n      name: '@deepseek-ai/dsh-skill-filesystem'\n",
      'skills/slides/SKILL.md': '---\nname: slides\ndescription: 做演示文稿\n---\n# 演示\n按步骤做幻灯片。',
      'skills/slides/reference.md': '参考资料',
      ...Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`skills/slides/aa-note-${String(i).padStart(2, '0')}.md`, 'n'])),
      'skills/slides/run.py': 'print("not packed")',
      'skills/cards/SKILL.md': '---\nname: cards\ndescription: 做图文卡片\n---\n',
      'package.json': '{}',
    },
    search: { description: '纯技能包', downloads: 900, version: '1.2.0' },
  },
  '@someone/dsh-design': {
    meta: { dsh: { bundle: { patch: './cordis.patch.yml' } } },
    files: { 'cordis.patch.yml': '- insert:\n    - name: dsh-design\n', 'lib/index.js': 'x', 'skills/design/SKILL.md': '---\nname: design\ndescription: 设计网页\n---\n' },
    search: { description: '带代码的设计插件', downloads: 500, version: '2.0.0' },
  },
  'dsh-tui': {
    meta: { dsh: { bundle: { patch: './cordis.patch.yml' } } },
    files: { 'cordis.patch.yml': '- insert:\n    - name: dsh-tui\n', 'lib/index.js': 'x' },
    search: { description: '终端界面', downloads: 2000, version: '0.3.0' },
  },
  'not-really-dsh': { meta: {}, files: { 'index.js': 'x' }, search: { description: 'spam', downloads: 5000, version: '1.0.0' } },
};
const requested = [];
const listing = (files) => {
  const root = [];
  for (const path of Object.keys(files)) {
    const parts = path.split('/');
    let level = root;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) { level.push({ name: part, size: files[path].length, type: 'file' }); return; }
      let dir = level.find((entry) => entry.name === part && entry.type === 'directory');
      if (!dir) { dir = { files: [], name: part, type: 'directory' }; level.push(dir); }
      level = dir.files;
    });
  }
  return root;
};
async function fakeFetch(input) {
  const url = String(input);
  requested.push(url);
  const reply = (body, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'Content-Type': type } });
  if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
    return reply({ objects: Object.entries(packages).map(([name, pkg]) => ({ downloads: { monthly: pkg.search.downloads }, package: { description: pkg.search.description, name, version: pkg.search.version } })) });
  }
  let match = /^https:\/\/registry\.npmjs\.org\/(.+)\/([^/]+)$/u.exec(url);
  if (match) { const pkg = packages[decodeURIComponent(match[1]).replace('%2f', '/')]; return pkg ? reply(pkg.meta) : new Response('no', { status: 404 }); }
  match = /^https:\/\/data\.jsdelivr\.com\/v1\/packages\/npm\/(.+)@([^@]+)$/u.exec(url);
  if (match) return reply({ files: listing(packages[match[1]].files) });
  match = /^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+?)@([^/]+)\/(.+)$/u.exec(url);
  if (match) { const text = packages[match[1]]?.files[match[3]]; return text === undefined ? new Response('no', { status: 404 }) : reply(text, 'text/plain'); }
  return new Response('unexpected', { status: 500 });
}

function memoryBucket() {
  const objects = new Map();
  const wrap = (value) => ({ body: new Blob([value]).stream(), json: async () => JSON.parse(new TextDecoder().decode(value)) });
  return {
    objects,
    async get(key) { return objects.has(key) ? wrap(objects.get(key)) : null; },
    async put(key, data) { objects.set(key, typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)); return { key }; },
    async delete(keys) { for (const key of [].concat(keys)) objects.delete(key); },
    async list({ prefix }) { return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) }; },
  };
}
function memoryD1() {
  const counts = new Map();
  return {
    prepare: () => ({ bind: (key, window, limit) => ({ key, limit, window }) }),
    async batch(statements) {
      return statements.map(({ key, window, limit }) => {
        const id = `${key}@${window}`; const used = counts.get(id) ?? 0;
        if (used >= limit) return { results: [], success: true };
        counts.set(id, used + 1);
        return { results: [{ used: used + 1 }], success: true };
      });
    },
  };
}

const env = { PLUGINS: memoryBucket(), RATE_DB: memoryD1(), RATE_SALT: 'salt' };
let clock = Date.UTC(2026, 10, 21, 12);
const worker = createPluginMarketWorker({ fetchImpl: fakeFetch, now: () => clock });
const call = (path) => worker.fetch(new Request(`https://market.test${path}`, { headers: { 'CF-Connecting-IP': '203.0.113.7' } }), env);

check((await (await call('/dsh/plugins')).json()).items.length === 0, 'empty before the first refresh');
await worker.scheduled({}, env, null);
let catalog = await (await call('/dsh/plugins')).json();
check(catalog.items.length === 0 && catalog.refreshing, 'first run only queues the npm search');
await worker.scheduled({}, env, null);
catalog = await (await call('/dsh/plugins')).json();
const byName = Object.fromEntries(catalog.items.map((item) => [item.name, item]));
check(!catalog.refreshing && catalog.items.length === 2 && !byName['not-really-dsh'] && !byName['dsh-tui'], 'second run describes them; only installable ones are listed (no dsh field, dsh-only: left out)');
check(catalog.scanned === 4 && catalog.total === 4, 'how many were checked is reported');
check(byName['dsh-pure-skills'].kind === 'skills' && byName['dsh-pure-skills'].skillCount === 2, 'pure skill package: installable, 2 skills');
check(byName['@someone/dsh-design'].kind === 'skills-partial', 'partial told apart from pure');
check(catalog.items[0].name === 'dsh-pure-skills', 'most downloaded first');
await worker.scheduled({}, env, null);
const searchesBefore = requested.filter((url) => url.includes('/-/v1/search')).length;
clock += 21 * 60 * 60 * 1000;
await worker.scheduled({}, env, null);
check(requested.filter((url) => url.includes('/-/v1/search')).length === searchesBefore + 1, 'a new pass starts once the last one is old enough');

const detail = await (await call(`/dsh/plugins/${encodeURIComponent('dsh-pure-skills')}`)).json();
check(detail.skills.length === 2 && detail.skills.some((skill) => skill.name === 'slides' && skill.description === '做演示文稿'), 'a package\'s skills with name and description');
const slides = detail.skills.find((skill) => skill.name === 'slides');
check(slides.files.every((file) => !file.path.endsWith('.py')), 'scripts are not part of a skill here');

const packed = await (await call(`/dsh/skills/${encodeURIComponent('dsh-pure-skills')}/${slides.index}/package`)).json();
check(/^dsh-dsh-pure-skills-slides$/u.test(packed.id) && packed.url.startsWith('/dsh/zips/'), 'skill packed under a dsh- id');
const zipResponse = await call(packed.url);
const zipBytes = new Uint8Array(await zipResponse.arrayBuffer());
check(crypto.createHash('sha256').update(zipBytes).digest('hex') === packed.sha256 && zipBytes.byteLength === packed.size, 'the download matches the sha256 given to the app');
const entries = Object.keys(unzipSync(zipBytes));
check(slides.files.length === 40 && slides.files[0].path.endsWith('SKILL.md'), 'over 40 files: SKILL.md is always kept (listed first)');
check(entries.some((name) => name.endsWith('/SKILL.md')) && entries.filter((name) => name.endsWith('.md')).length === 40 && !entries.some((name) => name.endsWith('.py')), 'zip: SKILL.md and text files, no scripts');
const checked = readPluginZip(zipBytes);
check(checked.manifest?.kind === 'skill' && checked.manifest.homepage.includes('npmjs.com/package/dsh-pure-skills') && /DeepSeek Harness/u.test(checked.manifest.author), 'our own plugin rules accept it; it says where it came from');
const again = await (await call(`/dsh/skills/${encodeURIComponent('dsh-pure-skills')}/${slides.index}/package`)).json();
check(again.sha256 === packed.sha256, 'built once per version (same checksum the second time)');

const partialDetail = await (await call(`/dsh/plugins/${encodeURIComponent('@someone/dsh-design')}`)).json();
const partialPacked = await (await call(`/dsh/skills/${encodeURIComponent('@someone/dsh-design')}/0/package`)).json();
const partialZip = new Uint8Array(await (await call(partialPacked.url)).arrayBuffer());
const partialManifest = JSON.parse(strFromU8(Object.entries(unzipSync(partialZip)).find(([name]) => name.endsWith('plugin.json'))[1]));
check(partialDetail.kind === 'skills-partial' && /专用工具或页面在这里没有/u.test(partialManifest.troubleshooting.join('')), 'a partial package\'s skill says its dsh tools are missing here');

check((await call(`/dsh/plugins/${encodeURIComponent('dsh-tui')}`)).status === 404, 'dsh-only: not listed, no install');
const fetchedBefore = requested.length;
check((await call(`/dsh/plugins/${encodeURIComponent('left-pad')}`)).status === 404 && requested.length === fetchedBefore, 'packages outside the catalog are not fetched');
check((await call(`/dsh/plugins/${encodeURIComponent('../../etc')}`)).status === 404, 'bad names refused');

console.log(`plugin market dsh smoke: ${checks} checks passed`);
