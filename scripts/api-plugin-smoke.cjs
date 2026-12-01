const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizePluginManifest } = require('../electron/pluginManifestRules.cjs');
const { buildApiRequest, isPrivateHost } = require('../electron/pluginApiRules.cjs');
const { createPluginApiService, createPluginSecretStore, runApiTool } = require('../electron/pluginApiService.cjs');
const { searchDsh, studyDsh } = require('../electron/dshStudy.cjs');

// API tool plugins (kind "api") and studying DeepSeek Harness plugins (2026-11-21).

let checks = 0;
const check = (fn) => { fn(); checks += 1; };

const weather = {
  api: {
    auth: { in: 'header', name: 'Authorization', value: 'Bearer {{secret.apiKey}}' },
    baseUrl: 'https://api.example.com/v1/',
    secrets: [{ getUrl: 'https://example.com/keys', key: 'apiKey', label: 'API Key' }],
    tools: [
      { args: [{ key: 'city', required: true, type: 'string' }, { key: 'days', type: 'number' }], name: 'forecast', path: '/weather/{{city}}', pick: 'data.today', query: { days: '{{days}}', lang: 'zh' } },
      { args: [{ key: 'text', required: true }], body: { input: '{{text}}', n: 1 }, method: 'POST', name: 'translate', path: '/translate' },
    ],
  },
  description: '查天气', id: 'weather-x', kind: 'api', name: '天气', permissions: ['run-program'],
};

const ok = normalizePluginManifest(weather);
check(() => assert.ok(ok.manifest, ok.error));
const { api } = ok.manifest;
check(() => assert.deepEqual(ok.manifest.permissions.sort(), ['credentials', 'network'], 'cannot claim run-program / hide network + key'));
check(() => assert.equal(api.baseUrl, 'https://api.example.com/v1'));

const bad = (patch, words) => {
  const result = normalizePluginManifest({ ...weather, api: { ...weather.api, ...patch } });
  assert.ok(result.error && words.test(result.error), `${JSON.stringify(patch)} → ${result.error}`);
};
check(() => bad({ baseUrl: 'http://api.example.com' }, /https/u));
check(() => bad({ baseUrl: 'https://192.168.1.5' }, /局域网/u));
check(() => bad({ baseUrl: 'https://localhost:8080' }, /局域网/u));
check(() => bad({ auth: { in: 'header', name: 'X', value: 'Bearer {{secret.other}}' } }, /secrets/u));
check(() => bad({ tools: [{ args: [], name: 'leak', path: '/x/{{secret.apiKey}}' }] }, /密钥只能/u));
check(() => bad({ tools: [{ args: [], name: 'bad', path: '/x/{{nope}}' }] }, /args/u));
check(() => bad({ tools: [{ args: [], name: 'up', path: '/../admin' }] }, /path/u));
check(() => bad({ tools: [{ args: [], method: 'DELETE', name: 'del', path: '/x' }] }, /GET 或 POST/u));
check(() => bad({ tools: [] }, /至少/u));
check(() => assert.equal(isPrivateHost('10.0.0.1'), true));
check(() => assert.equal(isPrivateHost('api.github.com'), false));

// Requests
const missing = buildApiRequest(api, 'forecast', { city: '北京' }, {});
check(() => assert.equal(missing.needsSecrets, true));
const request = buildApiRequest(api, 'forecast', { city: '北京/上海', days: '3' }, { apiKey: 'sk-secret-123' });
check(() => assert.equal(request.url, 'https://api.example.com/v1/weather/%E5%8C%97%E4%BA%AC%2F%E4%B8%8A%E6%B5%B7?days=3&lang=zh'));
check(() => assert.equal(request.init.headers.Authorization, 'Bearer sk-secret-123'));
check(() => assert.match(buildApiRequest(api, 'forecast', {}, { apiKey: 'k' }).error, /缺少参数 city/u));
check(() => assert.match(buildApiRequest(api, 'forecast', { city: 'a', days: 'x' }, { apiKey: 'k' }).error, /数字/u));
const post = buildApiRequest(api, 'translate', { text: 'hi' }, { apiKey: 'k' });
check(() => assert.deepEqual(JSON.parse(post.init.body), { input: 'hi', n: 1 }));
check(() => assert.match(buildApiRequest(api, 'nope', {}, {}).error, /没有工具/u));

// API docs write slots as {city}: read as a slot, never sent as the literal text (11-21 test).
const single = normalizePluginManifest({ ...weather, api: { ...weather.api, auth: null, secrets: [], tools: [{ args: [{ key: 'city', required: true }], name: 'now', path: '/{city}', query: { format: 'j1', q: '{city}' } }] } });
check(() => assert.equal(single.manifest.api.tools[0].path, '/{{city}}'));
check(() => assert.equal(buildApiRequest(single.manifest.api, 'now', { city: 'Beijing' }, {}).url, 'https://api.example.com/v1/Beijing?format=j1&q=Beijing'));
check(() => bad({ tools: [{ args: [], name: 'odd', path: '/x/{1}' }] }, /\{ \}/u));

(async () => {
  // Runner: pick, redaction, no redirects, errors
  const fakeFetch = (reply) => async (url, init) => ({ body: null, headers: { get: () => 'application/json' }, ok: reply.status < 300, status: reply.status, arrayBuffer: async () => Buffer.from(JSON.stringify(reply.body ?? {})), init, url });
  let seen;
  const result = await runApiTool({ api, args: { city: 'x' }, fetchImpl: async (url, init) => { seen = init; return fakeFetch({ body: { data: { today: { t: 21, echo: 'key sk-secret-123' } } }, status: 200 })(url, init); }, secrets: { apiKey: 'sk-secret-123' }, tool: 'forecast' });
  check(() => assert.equal(result.ok, true));
  check(() => assert.equal(seen.redirect, 'manual'));
  check(() => assert.equal(result.text, '{"t":21,"echo":"key ***"}', 'picked and the key cut out'));
  const redirect = await runApiTool({ api, args: { city: 'x' }, fetchImpl: fakeFetch({ status: 302 }), secrets: { apiKey: 'k' }, tool: 'forecast' });
  check(() => assert.match(redirect.error, /跳转/u));
  const failed = await runApiTool({ api, args: { city: 'x' }, fetchImpl: fakeFetch({ body: { error: 'bad key' }, status: 401 }), secrets: { apiKey: 'k' }, tool: 'forecast' });
  check(() => assert.match(failed.error, /401.*bad key/u));

  // Secret store: encrypted on disk, readable only through get()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-plugin-smoke-'));
  const safeStorage = {
    decryptString: (buffer) => Buffer.from(buffer.toString(), 'base64').toString().replace(/^enc:/u, ''),
    encryptString: (text) => Buffer.from(Buffer.from(`enc:${text}`).toString('base64')),
    getSelectedStorageBackend: () => 'dpapi',
    isEncryptionAvailable: () => true,
  };
  const store = createPluginSecretStore({ safeStorage, userDataPath: dir });
  const service = createPluginApiService({ fetchImpl: fakeFetch({ body: { data: { today: 'sunny' } }, status: 200 }), listPackages: () => [{ ...ok.manifest, folder: dir }], secretStore: store });
  check(() => assert.deepEqual(service.secretStatus({ id: 'weather-x' }).secrets.map((item) => item.saved), [false]));
  check(() => assert.match(service.setSecret({ id: 'weather-x', key: 'other', value: 'x' }).error, /没有这个密钥/u));
  service.setSecret({ id: 'weather-x', key: 'apiKey', value: '  sk-live-999 ' });
  check(() => assert.ok(!fs.readFileSync(path.join(dir, 'plugin-secrets.json'), 'utf8').includes('sk-live-999'), 'not stored as plain text'));
  check(() => assert.equal(service.secretStatus({ id: 'weather-x' }).secrets[0].saved, true));
  check(() => assert.equal('value' in service.secretStatus({ id: 'weather-x' }).secrets[0], false, 'status never carries the key'));
  const called = await service.call({ args: { city: 'x' }, id: 'weather-x', tool: 'forecast' });
  check(() => assert.equal(called.text, '"sunny"'));
  const tested = await service.test({ args: { city: 'x' }, manifest: { ...weather, id: 'weather-x' }, tool: 'forecast' });
  check(() => assert.equal(tested.ok, true, 'test uses keys already saved for that id'));
  const untested = await service.test({ args: { city: 'x' }, manifest: { ...weather, id: 'weather-new' }, tool: 'forecast' });
  check(() => assert.equal(untested.needsSecrets, true));
  service.setSecret({ id: 'weather-x', key: 'apiKey', value: 'again' });
  check(() => assert.equal(service.clearSecrets({ id: 'weather-x' }).ok, true));
  check(() => assert.equal(service.secretStatus({ id: 'weather-x' }).secrets[0].saved, false));
  const noEncryption = createPluginSecretStore({ safeStorage: { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' }, userDataPath: dir });
  check(() => assert.throws(() => noEncryption.set('weather-x', 'apiKey', 'x'), /加密/u));
  fs.rmSync(dir, { force: true, recursive: true });

  // Studying a dsh plugin on npm
  const npmFetch = async (url) => {
    const json = (body) => ({ json: async () => body, ok: true, status: 200, text: async () => JSON.stringify(body) });
    const text = (body) => ({ ok: true, status: 200, text: async () => body });
    if (url.includes('/-/v1/search')) return json({ objects: [{ downloads: { monthly: 900 }, package: { description: '查天气', name: 'dsh-weather' } }] });
    if (url.endsWith('/dsh-weather/latest')) return json({ description: '天气插件', dsh: { entry: './src/index.js' }, license: 'MIT', main: 'src/index.js', version: '1.2.0' });
    if (url.includes('data.jsdelivr.com')) return json({ files: [{ name: 'README.md', size: 10, type: 'file' }, { files: [{ name: 'index.js', size: 50, type: 'file' }], name: 'src', type: 'directory' }, { files: [{ name: 'x.js', type: 'file' }], name: 'node_modules', type: 'directory' }] });
    if (url.endsWith('/README.md')) return text('# 天气\n调用 open-meteo');
    if (url.endsWith('/src/index.js')) return text('fetch("https://api.open-meteo.com/v1/forecast")');
    return { ok: false, status: 404 };
  };
  const found = await searchDsh('天气', npmFetch);
  check(() => assert.deepEqual(found.results.map((item) => item.name), ['dsh-weather']));
  const study = await studyDsh('dsh-weather', npmFetch);
  check(() => assert.equal(study.ok, true));
  check(() => assert.equal(study.license, 'MIT'));
  check(() => assert.match(study.readme, /open-meteo/u));
  check(() => assert.deepEqual(study.code.map((item) => item.file), ['src/index.js']));
  check(() => assert.ok(!study.files.some((file) => file.includes('node_modules'))));
  const notThere = await studyDsh('dsh-nothing', npmFetch);
  check(() => assert.match(notThere.error, /没有/u));
  const badName = await studyDsh('../etc', npmFetch);
  check(() => assert.match(badName.error, /包名/u));

  // basedOn credit survives the manifest check, bad links are dropped
  const credited = normalizePluginManifest({ ...weather, basedOn: { license: 'MIT', name: 'dsh-weather', url: 'javascript:alert(1)' } });
  check(() => assert.deepEqual(credited.manifest.basedOn, { license: 'MIT', name: 'dsh-weather', url: '' }));

  console.log(`api plugin smoke: ${checks} checks passed`);
})().catch((error) => { console.error(error); process.exit(1); });
