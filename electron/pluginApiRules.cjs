// API tool plugins (kind "api", 2026-11-21): a plugin that only calls a public web API, written
// as data instead of code, so a character can make one in a chat and nothing runs on the computer.
// Shared by the app and the plugin market Worker (no file system, no network here).
//
//   "api": {
//     "baseUrl": "https://api.example.com/v1",          // https only; every call stays on this host
//     "secrets": [{ "key": "apiKey", "label": "API Key", "getUrl": "https://example.com/keys" }],
//     "auth": { "in": "header", "name": "Authorization", "value": "Bearer {{secret.apiKey}}" },
//     "tools": [{
//       "name": "search", "description": "…", "method": "GET", "path": "/search",
//       "query": { "q": "{{query}}", "lang": "zh" }, "body": null,
//       "args": [{ "key": "query", "description": "…", "required": true, "type": "string" }],
//       "pick": "data.items"                               // optional: the part of the answer to keep
//     }]
//   }
//
// Keys are entered by the user in the plugin's page, kept encrypted by the app and only ever put
// into the auth header or query parameter — never into the path or body, never shown to the
// character. {{name}} in path / query / body is one of the tool's args.

const TOOL_NAME = /^[a-z][a-z0-9_]{0,40}$/u;
const ARG_KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/u;
const SECRET_KEY = /^[A-Za-z][A-Za-z0-9_]{0,30}$/u;
const HEADER_NAME = /^[A-Za-z0-9-]{1,60}$/u;
const METHODS = new Set(['GET', 'POST']);
const ARG_TYPES = new Set(['string', 'number', 'boolean']);
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_.]{0,60})\s*\}\}/gu;
const MAX_TOOLS = 20;

function text(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Hosts a plugin may never call: this computer and private networks. */
function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (/^[\d.]+$/u.test(host)) {
    const [a, b] = host.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return host.includes(':'); // IPv6 literals: not worth the risk
}

function placeholders(value) {
  return [...String(value).matchAll(PLACEHOLDER)].map((match) => match[1]);
}

/** Every string inside a JSON template (body), with nesting and size limits. */
function templateStrings(value, depth = 0) {
  if (depth > 6) throw new Error('too-deep');
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.slice(0, 50).flatMap((item) => templateStrings(item, depth + 1));
  if (value && typeof value === 'object') return Object.values(value).slice(0, 50).flatMap((item) => templateStrings(item, depth + 1));
  return [];
}

/**
 * API docs write path slots as {city}; ours are {{city}}. A single-brace slot is read as one, so
 * "/{city}" is never sent as the literal text (it was: the service answered for some other place).
 */
function doubleBraces(value) {
  return typeof value === 'string' ? value.replace(/(^|[^{])\{([A-Za-z][A-Za-z0-9_]{0,40})\}(?!\})/gu, '$1{{$2}}') : value;
}

function deepDoubleBraces(value) {
  if (typeof value === 'string') return doubleBraces(value);
  if (Array.isArray(value)) return value.map(deepDoubleBraces);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deepDoubleBraces(item)]));
  return value;
}

function stringMap(value, maxEntries = 20) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => /^[A-Za-z0-9_.[\]-]{1,60}$/u.test(key) && ['string', 'number', 'boolean'].includes(typeof item))
    .slice(0, maxEntries)
    .map(([key, item]) => [key, String(item).slice(0, 500)]));
}

/** Checks the "api" section; returns { api } or { error } in words a user understands. */
function normalizeApiSection(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'api 插件需要写 api（接口地址和工具）。' };
  let base;
  try {
    base = new URL(text(raw.baseUrl, 300));
  } catch {
    return { error: 'api.baseUrl 不是一个网址。' };
  }
  if (base.protocol !== 'https:') return { error: 'api.baseUrl 必须是 https 地址。' };
  if (isPrivateHost(base.hostname)) return { error: 'api 插件不能调用本机或局域网地址。' };
  if (base.username || base.password || base.search || base.hash) return { error: 'api.baseUrl 里不能带账号、参数或 #。' };

  const secrets = (Array.isArray(raw.secrets) ? raw.secrets : []).slice(0, 5).map((item) => ({
    getUrl: /^https:\/\//u.test(text(item?.getUrl, 300)) ? text(item.getUrl, 300) : '',
    help: text(item?.help, 200),
    key: text(item?.key, 31),
    label: text(item?.label, 40) || text(item?.key, 31),
  })).filter((item) => SECRET_KEY.test(item.key));
  const secretKeys = new Set(secrets.map((item) => item.key));

  let auth = null;
  if (raw.auth && typeof raw.auth === 'object') {
    const where = raw.auth.in === 'query' ? 'query' : 'header';
    const name = text(raw.auth.name, 60);
    const value = text(raw.auth.value, 300);
    if (!HEADER_NAME.test(name) || !value) return { error: 'api.auth 要写 name（请求头或参数名）和 value（例如 "Bearer {{secret.apiKey}}"）。' };
    const used = placeholders(value);
    if (!used.length || used.some((item) => !item.startsWith('secret.') || !secretKeys.has(item.slice(7)))) {
      return { error: 'api.auth.value 里只能用 {{secret.名字}}，名字要在 api.secrets 里声明。' };
    }
    auth = { in: where, name, value };
  }

  const tools = [];
  for (const item of (Array.isArray(raw.tools) ? raw.tools : []).slice(0, MAX_TOOLS)) {
    const name = text(item?.name, 41);
    if (!TOOL_NAME.test(name)) return { error: `工具名“${name}”不合格：小写英文、数字和下划线。` };
    if (tools.some((tool) => tool.name === name)) return { error: `工具名“${name}”重复了。` };
    const method = text(item?.method, 6).toUpperCase() || 'GET';
    if (!METHODS.has(method)) return { error: `工具“${name}”的 method 只能是 GET 或 POST。` };
    const args = (Array.isArray(item?.args) ? item.args : []).slice(0, 12).map((arg) => ({
      description: text(arg?.description, 200),
      key: text(arg?.key, 41),
      required: arg?.required === true,
      type: ARG_TYPES.has(arg?.type) ? arg.type : 'string',
    })).filter((arg) => ARG_KEY.test(arg.key));
    const argKeys = new Set(args.map((arg) => arg.key));
    const path = doubleBraces(text(item?.path, 300)) || '/';
    if (!path.startsWith('/') || path.includes('..') || /[?#]/u.test(path.replace(PLACEHOLDER, ''))) return { error: `工具“${name}”的 path 要以 / 开头，不能带 ? # 或 ..` };
    if (/[{}]/u.test(path.replace(PLACEHOLDER, ''))) return { error: `工具“${name}”的 path 里有没认出来的 { }：参数写成 {{名字}}。` };
    const query = Object.fromEntries(Object.entries(stringMap(item?.query)).map(([key, value]) => [key, doubleBraces(value)]));
    const headers = Object.fromEntries(Object.entries(stringMap(item?.headers, 10)).filter(([key]) => HEADER_NAME.test(key) && !/^(authorization|cookie|host)$/iu.test(key)).map(([key, value]) => [key, doubleBraces(value)]));
    let body = null;
    if (method === 'POST' && item?.body !== undefined && item?.body !== null) {
      if (typeof item.body !== 'object') return { error: `工具“${name}”的 body 要是 JSON 对象。` };
      try {
        templateStrings(item.body);
      } catch {
        return { error: `工具“${name}”的 body 嵌套太深。` };
      }
      if (JSON.stringify(item.body).length > 8000) return { error: `工具“${name}”的 body 太大。` };
      body = deepDoubleBraces(item.body);
    }
    const used = [path, ...Object.values(query), ...Object.values(headers), ...(body ? templateStrings(body) : [])].flatMap(placeholders);
    const unknown = used.find((key) => !argKeys.has(key));
    if (unknown) {
      return { error: unknown.startsWith('secret.') ? `工具“${name}”：密钥只能放在 api.auth 里。` : `工具“${name}”用了 {{${unknown}}}，但 args 里没有这个参数。` };
    }
    tools.push({ args, body, description: text(item?.description, 300), headers, method, name, path, pick: text(item?.pick, 120), query });
  }
  if (!tools.length) return { error: 'api 插件至少要有一个工具（api.tools）。' };
  return { api: { auth, baseUrl: base.toString().replace(/\/+$/u, ''), secrets, tools } };
}

function fill(template, args, encode) {
  return String(template).replace(PLACEHOLDER, (_match, key) => {
    const value = args[key];
    return value === undefined || value === null ? '' : encode(String(value));
  });
}

function fillBody(value, args) {
  if (typeof value === 'string') {
    const whole = /^\{\{\s*([A-Za-z][A-Za-z0-9_]{0,40})\s*\}\}$/u.exec(value);
    if (whole) return args[whole[1]] ?? null; // keeps numbers and booleans typed
    return fill(value, args, (item) => item);
  }
  if (Array.isArray(value)) return value.map((item) => fillBody(item, args));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillBody(item, args)]));
  return value;
}

/** The call's args, checked against what the tool declares. */
function checkArgs(tool, input) {
  const args = {};
  for (const arg of tool.args) {
    let value = input?.[arg.key];
    if (value === undefined || value === null || value === '') {
      if (arg.required) return { error: `缺少参数 ${arg.key}（${arg.description || '必填'}）。` };
      continue;
    }
    if (arg.type === 'number') {
      value = Number(value);
      if (!Number.isFinite(value)) return { error: `参数 ${arg.key} 要是数字。` };
    } else if (arg.type === 'boolean') {
      value = value === true || value === 'true';
    } else {
      value = String(value).slice(0, 2000);
    }
    args[arg.key] = value;
  }
  return { args };
}

/**
 * The request a tool call makes: { url, init } or { error }. `secrets` are the user's saved keys
 * for this plugin. The url always stays on the plugin's own host and under its base path.
 */
function buildApiRequest(api, toolName, input, secrets = {}) {
  const tool = api.tools.find((item) => item.name === toolName);
  if (!tool) return { error: `没有工具 ${toolName}，有：${api.tools.map((item) => item.name).join('、')}` };
  const checked = checkArgs(tool, input);
  if (checked.error) return checked;
  const { args } = checked;
  const base = new URL(api.baseUrl);
  const url = new URL(`${base.pathname.replace(/\/+$/u, '')}${fill(tool.path, args, encodeURIComponent)}`, base.origin);
  const basePath = base.pathname.replace(/\/+$/u, '');
  if (url.origin !== base.origin || (basePath && !(`${url.pathname}/`).startsWith(`${basePath}/`))) return { error: '请求地址跑出了插件的接口地址，没有发出。' };
  for (const [key, template] of Object.entries(tool.query)) {
    const value = fill(template, args, (item) => item);
    if (value !== '') url.searchParams.set(key, value);
  }
  const headers = { Accept: 'application/json, text/plain;q=0.8, */*;q=0.5' };
  for (const [key, template] of Object.entries(tool.headers)) headers[key] = fill(template, args, (item) => item.replace(/[\r\n]/gu, ' '));
  const missing = api.secrets.filter((item) => !secrets[item.key]);
  if (api.auth) {
    if (missing.length) return { error: `还没填密钥：${missing.map((item) => item.label).join('、')}。请用户在插件页面里填写。`, needsSecrets: true };
    const value = api.auth.value.replace(PLACEHOLDER, (_match, key) => String(secrets[key.slice(7)] ?? ''));
    if (api.auth.in === 'query') url.searchParams.set(api.auth.name, value);
    else headers[api.auth.name] = value;
  }
  const init = { headers, method: tool.method };
  if (tool.method === 'POST') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(tool.body ? fillBody(tool.body, args) : args);
  }
  return { init, tool, url: url.toString() };
}

/** a.b.0.c → the part of a JSON answer it points at (undefined when missing). */
function pickPath(data, path) {
  if (!path) return data;
  return path.split('.').filter(Boolean).reduce((value, part) => (value === undefined || value === null ? undefined : value[/^\d+$/u.test(part) ? Number(part) : part]), data);
}

module.exports = { buildApiRequest, isPrivateHost, normalizeApiSection, pickPath };
