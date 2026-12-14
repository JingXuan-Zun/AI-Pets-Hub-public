// Plugin packages: install from a folder (plugin.json or a bare SKILL.md), replace keeping the
// previous version, install from a zip (GitHub layout), refuse bad manifests, uninstall.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const { createPluginPackageService, parseGitHubUrl } = require('../electron/pluginPackageService.cjs');
const { normalizePluginManifest } = require('../electron/pluginPackageManifest.cjs');
const { unzipWithLimits } = require('../electron/pluginZipRules.cjs');
const { isInsideDirectory } = require('../electron/pathInside.cjs');
const crypto = require('node:crypto');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-packages-'));
const trashed = [];
const service = createPluginPackageService({ userDataPath: path.join(base, 'userData'), trashItem: async (folder) => { trashed.push(folder); fs.rmSync(folder, { recursive: true }); } });
const write = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };

(async () => {
  // A skill folder written for other tools: only SKILL.md.
  write(path.join(base, 'src/drawing/SKILL.md'), '---\nname: drawing-teacher\ndescription: 当绘画老师\n---\n# 绘画老师\n正文');
  const skill = await service.installFromFolder(path.join(base, 'src/drawing'));
  assert.equal(skill.ok, true, skill.error);
  assert.deepEqual([skill.manifest.id, skill.manifest.kind, skill.manifest.name, skill.manifest.permissions], ['drawing-teacher', 'skill', '绘画老师', ['read-instructions']]);
  assert.ok(fs.existsSync(path.join(service.pluginsRoot, 'drawing-teacher', 'plugin.json')), 'generated manifest is stored');
  assert.match(service.readSkillText('drawing-teacher'), /正文/u);

  // An MCP plugin with its own manifest; reinstalling keeps the previous version.
  const mcpManifest = { id: 'weather-tool', kind: 'mcp', name: '天气工具', description: '查天气', version: '1.0.0', mcp: { command: 'node', args: ['server.js'] }, permissions: ['network', 'bogus'] };
  write(path.join(base, 'src/weather/plugin.json'), JSON.stringify(mcpManifest));
  write(path.join(base, 'src/weather/server.js'), '// v1');
  write(path.join(base, 'src/weather/node_modules/big/index.js'), 'skipped');
  assert.equal((await service.installFromFolder(path.join(base, 'src/weather'))).ok, true);
  assert.equal(fs.existsSync(path.join(service.pluginsRoot, 'weather-tool', 'node_modules')), false, 'node_modules is not copied');
  write(path.join(base, 'src/weather/plugin.json'), JSON.stringify({ ...mcpManifest, version: '1.1.0' }));
  const update = await service.installFromFolder(path.join(base, 'src/weather'));
  assert.equal(update.replaced, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(service.pluginsRoot, '.previous', 'weather-tool', 'plugin.json'), 'utf8')).version, '1.0.0');
  assert.deepEqual(service.list().map((item) => `${item.id}@${item.version}`).sort(), ['drawing-teacher@0.1.0', 'weather-tool@1.1.0']);
  assert.deepEqual(service.list().find((item) => item.id === 'weather-tool').permissions, ['network'], 'unknown permissions dropped');

  // Zip in GitHub layout ("repo-main/…"), with a sub folder and a zip-slip entry.
  const zip = zipSync({
    'repo-main/README.md': strToU8('readme'),
    'repo-main/skills/a/SKILL.md': strToU8('---\nname: skill-a\ndescription: A\n---\n# A'),
    'repo-main/skills/b/SKILL.md': strToU8('---\nname: skill-b\ndescription: B\n---\n# B'),
    '../evil.txt': strToU8('x'),
  });
  assert.match((await service.installFromZipBytes(zip)).error, /有 2 个插件/u, 'several plugins need a folder link');
  assert.equal((await service.installFromZipBytes(zip, 'skills/b')).manifest.id, 'skill-b');
  assert.equal(fs.existsSync(path.join(base, 'userData', 'evil.txt')), false, 'no writes outside the staging folder');

  // A failed swap puts the installed version back; nothing half-copied stays behind.
  write(path.join(base, 'src/weather/plugin.json'), JSON.stringify({ ...mcpManifest, version: '2.0.0' }));
  const realRename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (String(from).includes(`${path.sep}.staging${path.sep}`)) throw new Error('disk full');
    return realRename(from, to);
  };
  const failed = await service.installFromFolder(path.join(base, 'src/weather'));
  fs.renameSync = realRename;
  assert.equal(failed.ok, false);
  assert.match(failed.error, /放回去/u);
  assert.equal(JSON.parse(fs.readFileSync(path.join(service.pluginsRoot, 'weather-tool', 'plugin.json'), 'utf8')).version, '1.1.0', 'old version restored');
  assert.deepEqual(fs.readdirSync(path.join(service.pluginsRoot, '.staging')).filter((name) => name.startsWith('install-')), [], 'staged copy cleaned up');

  // Zip bombs are refused from the declared sizes, before anything is inflated.
  const big = zipSync({ 'bomb/SKILL.md': strToU8('---\nname: bomb\ndescription: x\n---\n'), 'bomb/zeros.bin': new Uint8Array(101 * 1024 * 1024) }, { level: 1 });
  assert.match((await service.installFromZipBytes(big)).error, /太大了/u);
  const many = zipSync({ 'a.txt': strToU8('1'), 'b.txt': strToU8('2'), 'c.txt': strToU8('3') });
  assert.throws(() => unzipWithLimits(many, { maxFiles: 2 }), /文件太多/u);
  assert.throws(() => unzipWithLimits(many, { maxTotalBytes: 2 }), /超过/u);
  assert.equal(Object.keys(unzipWithLimits(many)).length, 3);

  // The market checksum is required and must match.
  const skillZip = zipSync({ 'm/SKILL.md': strToU8('---\nname: market-skill\ndescription: M\n---\n# M') });
  const market = createPluginPackageService({ userDataPath: path.join(base, 'u3'), trashItem: async () => {}, fetchImpl: async () => ({ ok: true, arrayBuffer: async () => skillZip.buffer.slice(skillZip.byteOffset, skillZip.byteOffset + skillZip.byteLength) }) });
  assert.match((await market.installFromMarket({ url: 'https://market.example/p.zip' })).error, /校验值/u, 'no checksum, no install');
  assert.match((await market.installFromMarket({ url: 'https://market.example/p.zip', sha256: 'abc' })).error, /校验值/u);
  assert.match((await market.installFromMarket({ url: 'https://market.example/p.zip', sha256: '0'.repeat(64) })).error, /不一致/u);
  const good = crypto.createHash('sha256').update(skillZip).digest('hex');
  assert.equal((await market.installFromMarket({ url: 'https://market.example/p.zip', sha256: good.toUpperCase() })).manifest.id, 'market-skill');

  // Inside a folder means inside, not "starts with the same letters".
  const root = path.join(base, 'plugins', 'weather');
  assert.equal(isInsideDirectory(path.join(root, 'SKILL.md'), root), true);
  assert.equal(isInsideDirectory(path.join(base, 'plugins', 'weather-evil', 'SKILL.md'), root), false);
  assert.equal(isInsideDirectory(path.join(root, '..', 'x'), root), false);
  assert.equal(isInsideDirectory(root, root), false);
  assert.equal(isInsideDirectory(root, root, { orSame: true }), true);
  assert.equal(service.writeDraft({ id: 'draft-a', files: { '../draft-a-evil/x.txt': 'x' } }).ok, false, 'drafts stay in their folder');

  // Bad manifests are explained.
  assert.match(normalizePluginManifest({ id: 'Bad Id', kind: 'skill', name: 'x', description: 'y' }).error, /id/u);
  assert.match(normalizePluginManifest({ id: 'ok-id', kind: 'native', name: 'x', description: 'y' }).error, /不支持的插件类型/u);
  assert.match(normalizePluginManifest({ id: 'ok-id', kind: 'mcp', name: 'x', description: 'y' }).error, /mcp\.command/u);

  assert.deepEqual(parseGitHubUrl('https://github.com/me/pets-plugins/tree/main/plugins/weather'), { subPath: 'plugins/weather', zipUrl: 'https://codeload.github.com/me/pets-plugins/zip/main' });
  assert.deepEqual(parseGitHubUrl('https://github.com/me/repo.git'), { subPath: '', zipUrl: 'https://codeload.github.com/me/repo/zip/HEAD' });
  assert.equal(parseGitHubUrl('https://example.com/a/b'), null);
  const offline = createPluginPackageService({ userDataPath: path.join(base, 'u2'), trashItem: async () => {}, fetchImpl: async () => { throw new Error('ENOTFOUND'); } });
  assert.match((await offline.installFromGitHub('https://github.com/me/repo')).error, /连不上 GitHub/u);

  assert.equal((await service.uninstall('drawing-teacher')).ok, true);
  assert.equal((await service.uninstall('../userData')).ok, false, 'only plugin folders can be removed');
  assert.deepEqual(service.list().map((item) => item.id).sort(), ['skill-b', 'weather-tool']);

  fs.rmSync(base, { recursive: true, force: true });
  console.log('plugin package service smoke passed');
})().catch((error) => { console.error(error); process.exit(1); });
