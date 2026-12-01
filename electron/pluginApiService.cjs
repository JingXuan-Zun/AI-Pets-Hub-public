const fs = require('fs');
const path = require('path');
const { buildApiRequest, pickPath } = require('./pluginApiRules.cjs');
const { normalizePluginManifest } = require('./pluginManifestRules.cjs');

// Runs the tools of API plugins (kind "api", see pluginApiRules.cjs) and keeps their keys.
// Keys are typed by the user into the plugin's page, encrypted with the system's safe storage
// (userData/plugin-secrets.json) and only read here, when a call is made: the pages and the
// character can save, check and remove a key, never read it back. Answers are trimmed and any
// key that the service echoes back is cut out before the character sees them.

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_TEXT = 6000;

function createPluginSecretStore({ userDataPath, safeStorage }) {
  const file = path.join(userDataPath, 'plugin-secrets.json');
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
  };
  const write = (data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  };
  const usable = () => Boolean(safeStorage?.isEncryptionAvailable?.()) && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  return {
    clear(pluginId) {
      const data = read();
      delete data[pluginId];
      write(data);
    },
    /** For calls only (main process). */
    get(pluginId) {
      const saved = read()[pluginId] ?? {};
      const values = {};
      for (const [key, ciphertext] of Object.entries(saved)) {
        try { values[key] = safeStorage.decryptString(Buffer.from(String(ciphertext), 'base64')); } catch { /* unreadable: treated as missing */ }
      }
      return values;
    },
    has(pluginId) {
      return Object.fromEntries(Object.keys(read()[pluginId] ?? {}).map((key) => [key, true]));
    },
    set(pluginId, key, value) {
      if (!usable()) throw new Error('这台电脑上没法加密保存密钥（系统的加密存储不可用）。');
      const data = read();
      const trimmed = String(value ?? '').trim();
      data[pluginId] = { ...(data[pluginId] ?? {}) };
      if (trimmed) data[pluginId][key] = safeStorage.encryptString(trimmed).toString('base64');
      else delete data[pluginId][key];
      write(data);
    },
  };
}

async function readLimited(response) {
  if (!response.body?.getReader) return Buffer.from(await response.arrayBuffer()).subarray(0, MAX_RESPONSE_BYTES);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    size += value.byteLength;
    if (size >= MAX_RESPONSE_BYTES) { await reader.cancel().catch(() => undefined); break; }
  }
  return Buffer.concat(chunks).subarray(0, MAX_RESPONSE_BYTES);
}

function redact(text, secrets) {
  return Object.values(secrets).filter((value) => value && value.length >= 4)
    .reduce((result, value) => result.split(value).join('***'), text);
}

/** One tool call: { ok, status, text } or { ok: false, error }. */
async function runApiTool({ api, tool, args, secrets, fetchImpl = globalThis.fetch }) {
  const request = buildApiRequest(api, tool, args, secrets);
  if (request.error) return { error: request.error, needsSecrets: Boolean(request.needsSecrets), ok: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    // No redirects: a redirect could carry the key to another host.
    response = await fetchImpl(request.url, { ...request.init, redirect: 'manual', signal: controller.signal });
  } catch (error) {
    clearTimeout(timer);
    return { error: controller.signal.aborted ? '接口 15 秒没回应。' : `连不上接口：${redact(error?.message || String(error), secrets)}`, ok: false };
  }
  try {
    if (response.status >= 300 && response.status < 400) return { error: `接口要求跳转到别的地址（${response.status}），为了密钥安全没有跟过去。`, ok: false };
    const raw = (await readLimited(response)).toString('utf8');
    let text = raw;
    const type = String(response.headers.get?.('content-type') ?? '');
    if (/json/iu.test(type) || /^\s*[[{]/u.test(raw)) {
      try {
        const data = JSON.parse(raw);
        const picked = response.ok ? pickPath(data, request.tool.pick) : data;
        text = JSON.stringify(picked === undefined ? data : picked);
      } catch { /* not JSON after all */ }
    } else if (/html/iu.test(type)) {
      text = raw.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/giu, ' ').replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ');
    }
    text = redact(text, secrets);
    const trimmed = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…（后面还有，共 ${text.length} 字）` : text;
    return response.ok
      ? { ok: true, status: response.status, text: trimmed }
      : { error: `接口返回 ${response.status}：${trimmed.slice(0, 600)}`, ok: false, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

function createPluginApiService({ listPackages, secretStore, fetchImpl = globalThis.fetch, log }) {
  const findApi = (id) => listPackages().find((pack) => pack.id === id && pack.kind === 'api') ?? null;
  return {
    async call({ id, tool, args }) {
      const pack = findApi(String(id ?? ''));
      if (!pack?.api) return { error: '没有这个 API 插件。', ok: false };
      const result = await runApiTool({ api: pack.api, args, fetchImpl, secrets: secretStore.get(pack.id), tool: String(tool ?? '') });
      log?.('api plugin call', { id: pack.id, ok: result.ok, status: result.status, tool });
      return result;
    },
    /** Before installing: checks a plugin.json and tries one call (with keys already saved for that id). */
    async test({ manifest, tool, args }) {
      const checked = normalizePluginManifest(manifest);
      if (checked.error) return { error: checked.error, ok: false };
      if (checked.manifest.kind !== 'api') return { error: '这不是 api 插件。', ok: false };
      return runApiTool({ api: checked.manifest.api, args, fetchImpl, secrets: secretStore.get(checked.manifest.id), tool: String(tool ?? '') });
    },
    /** Uninstalling a plugin deletes its keys too. */
    clearSecrets({ id }) {
      if (!/^[a-z0-9][a-z0-9._-]{1,62}$/u.test(String(id ?? ''))) return { error: '插件 id 不对。', ok: false };
      secretStore.clear(String(id));
      log?.('api plugin keys removed', { id });
      return { ok: true };
    },
    secretStatus({ id }) {
      const pack = findApi(String(id ?? ''));
      const saved = secretStore.has(String(id ?? ''));
      return { ok: true, secrets: (pack?.api?.secrets ?? []).map((item) => ({ ...item, saved: Boolean(saved[item.key]) })) };
    },
    setSecret({ id, key, value }) {
      const pack = findApi(String(id ?? ''));
      if (!pack?.api?.secrets.some((item) => item.key === key)) return { error: '这个插件没有这个密钥。', ok: false };
      secretStore.set(pack.id, key, value);
      log?.('api plugin key saved', { id: pack.id, key, removed: !String(value ?? '').trim() });
      return { ok: true };
    },
  };
}

function registerPluginApiIpcHandlers({ ipcMain, service, log = () => undefined }) {
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (_event, request) => {
      try {
        return await handler(request ?? {});
      } catch (error) {
        log(`failed ${channel}`, error instanceof Error ? error.message : String(error));
        return { error: error instanceof Error ? error.message : '插件操作失败。', ok: false };
      }
    });
  };
  handle('desktop-pet:plugins-api-call', (request) => service.call(request));
  handle('desktop-pet:plugins-api-test', (request) => service.test(request));
  handle('desktop-pet:plugins-secret-status', (request) => service.secretStatus(request));
  handle('desktop-pet:plugins-secret-set', (request) => service.setSecret(request));
  handle('desktop-pet:plugins-secret-clear', (request) => service.clearSecrets(request));
}

module.exports = { createPluginApiService, createPluginSecretStore, registerPluginApiIpcHandlers, runApiTool };
