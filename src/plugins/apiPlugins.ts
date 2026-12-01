import { openSettingsPage } from '../components/chat/hub/settingsPageRequest';
import { stringArg } from '../platform-capabilities/platformCapabilityArgs';
import type { PlatformCapability } from '../platform-capabilities/platformCapabilityTypes';
import { makerName, nextVersion } from './pluginCreationCapabilities';
import { installPluginFromFolder, listPluginPackages, type PluginPackageManifest } from './pluginPackages';
import { isPluginEnabledForPet } from './pluginRoleAccess';
import type { PluginManifest } from './pluginTypes';

// API tool plugins (kind "api", 2026-11-21, user: tools should be made in a chat, without
// setting up the dev assistant). A plugin that only calls a public web API is written as data —
// address, tools, which key it needs — and runs in the main process (electron/pluginApiService.cjs):
// nothing runs on the computer, calls stay on the declared host, and the key is typed by the user
// into the plugin's page and never seen by the character.
//
// The character can also study a DeepSeek Harness plugin on npm and rebuild it our way: rules
// and steps → a skill; calls to a public API → an API plugin; anything else → the dev assistant.

export interface ApiPluginSecret { getUrl: string; help: string; key: string; label: string }
export interface ApiPluginArg { description: string; key: string; required: boolean; type: 'boolean' | 'number' | 'string' }
export interface ApiPluginTool { args: ApiPluginArg[]; body: unknown; description: string; headers: Record<string, string>; method: 'GET' | 'POST'; name: string; path: string; pick: string; query: Record<string, string> }
export interface ApiPluginSection { auth: { in: 'header' | 'query'; name: string; value: string } | null; baseUrl: string; secrets: ApiPluginSecret[]; tools: ApiPluginTool[] }
export interface PluginBasedOn { license: string; name: string; url: string }
export type ApiCallResult = { ok: true; status: number; text: string } | { ok: false; error: string; needsSecrets?: boolean; status?: number };
export interface DshStudy {
  code: Array<{ file: string; text: string }>;
  description: string;
  dsh: string;
  files: string[];
  homepage: string;
  keywords: string[];
  license: string;
  name: string;
  npm: string;
  ok: true;
  readme: string;
  skillFiles: string[];
  version: string;
}

const CHANGED_KEY = 'desktop-pet.api-plugins.changed';
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,62}$/u;
let cache: PluginPackageManifest[] = [];

function shell() {
  return typeof window === 'undefined' ? undefined : window.desktopPetShell?.plugins;
}

/** Re-reads the installed API plugins (after an install here, or one in another window). */
export async function refreshApiPlugins(announce = true) {
  cache = (await listPluginPackages()).filter((pack) => pack.kind === 'api' && pack.api);
  if (announce) {
    try { window.localStorage.setItem(CHANGED_KEY, String(Date.now())); } catch { /* the other windows refresh on their next list */ }
  }
  return cache;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => { if (event.key === CHANGED_KEY) void refreshApiPlugins(false); });
  void refreshApiPlugins(false).catch(() => undefined);
}

export function installedApiPlugins() {
  return cache;
}

/** The plugin market's entry for an API plugin; ready once every key it needs is saved. */
export async function describeApiPackages(packages: PluginPackageManifest[]): Promise<PluginManifest[]> {
  const result: PluginManifest[] = [];
  for (const pack of packages.filter((item) => item.kind === 'api' && item.api)) {
    const status = await shell()?.secretStatus?.(pack.id).catch(() => null);
    const missing = status && 'secrets' in status ? status.secrets.filter((item) => !item.saved) : [];
    result.push({
      basedOn: pack.basedOn ?? undefined,
      description: pack.description,
      enabledByDefault: true,
      examples: pack.examples,
      id: `api:${pack.id}`,
      kind: 'api',
      name: pack.name,
      packageId: pack.id,
      permissions: pack.permissions,
      readme: `接口：${pack.api!.baseUrl}\n工具：\n${pack.api!.tools.map((tool) => `- ${tool.name}：${tool.description || tool.method + ' ' + tool.path}`).join('\n')}`,
      requires: pack.requires,
      roleScoped: true,
      setup: pack.setup,
      source: `插件包 v${pack.version}${pack.author ? ` · ${pack.author}` : ''}`,
      status: missing.length ? { note: `还没填：${missing.map((item) => item.label).join('、')}（在下面的密钥框里填）`, ready: false } : { ready: true },
      troubleshooting: pack.troubleshooting,
      useWhen: pack.useWhen,
    });
  }
  return result;
}

function toolLine(pack: PluginPackageManifest, tool: ApiPluginTool) {
  const args = tool.args.map((arg) => `${arg.key}${arg.required ? '' : '?'}:${arg.type}${arg.description ? `(${arg.description})` : ''}`).join(', ');
  return `${pack.id}/${tool.name}(${args})${tool.description ? ` ${tool.description}` : ''}${tool.method === 'POST' ? ' [会改动/提交，先问用户]' : ''}`;
}

function parseJson(text: string): { error: string } | { value: unknown } {
  if (!text.trim()) return { value: {} };
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { error: `不是合法的 JSON：${error instanceof Error ? error.message : String(error)}` };
  }
}

function findTool(pluginId: string, toolName: string) {
  const pack = cache.find((item) => item.id === pluginId.replace(/^api:/u, ''));
  return { pack, tool: pack?.api?.tools.find((item) => item.name === toolName) };
}

const callApi: PlatformCapability = {
  args: [
    { description: 'API 插件 id', key: 'plugin', required: true, type: 'string' },
    { description: '工具名', key: 'tool', required: true, type: 'string' },
    { description: '参数，JSON 对象，例如 {"city":"北京"}', key: 'args', type: 'string' },
  ],
  get description() {
    const lines = cache.flatMap((pack) => pack.api!.tools.map((tool) => toolLine(pack, tool)));
    return `Call a tool of an installed API plugin (plugins that call a web API; the key, if any, is added by the app — never ask the user for it in chat). ${lines.length ? `Installed: ${lines.join('; ')}` : 'None installed yet.'}`;
  },
  confirmWhen: (args) => findTool(stringArg(args, 'plugin'), stringArg(args, 'tool')).tool?.method === 'POST',
  describe: (args) => {
    const { pack, tool } = findTool(stringArg(args, 'plugin'), stringArg(args, 'tool'));
    return `用「${pack?.name ?? stringArg(args, 'plugin')}」${tool?.description ? `：${tool.description}` : `的 ${stringArg(args, 'tool')}`}`;
  },
  group: '插件',
  id: 'plugins.call_api',
  // What a third-party service does with the call is out of our hands.
  irreversible: () => true,
  risk: 'change',
  run: async (context, args) => {
    const { pack, tool } = findTool(stringArg(args, 'plugin'), stringArg(args, 'tool'));
    if (!pack) return { ok: false, text: `没有这个 API 插件。已装的：${cache.map((item) => item.id).join('、') || '（没有）'}` };
    if (!tool) return { ok: false, text: `「${pack.name}」没有工具 ${stringArg(args, 'tool')}，有：${pack.api!.tools.map((item) => item.name).join('、')}` };
    if (!isPluginEnabledForPet(`api:${pack.id}`, context.petId, true)) return { ok: false, text: `「${pack.name}」没有给你开启，请用户在插件市场里为你打开。` };
    const parsed = parseJson(stringArg(args, 'args'));
    if ('error' in parsed) return { ok: false, text: `args ${parsed.error}` };
    const result = await shell()?.apiCall?.(pack.id, tool.name, (parsed.value ?? {}) as Record<string, unknown>);
    if (!result) return { ok: false, text: '只能在桌面版里用。' };
    if ('error' in result) {
      if (result.needsSecrets) openSettingsPage('extension-plugins', `api:${pack.id}`);
      return { ok: false, text: result.needsSecrets ? `${result.error}已经打开了它的插件页，请用户把 Key 填进密钥框（不要让用户在聊天里发 Key）。` : result.error };
    }
    return { ok: true, text: result.text };
  },
  title: '用 API 插件',
};

const createApiTool: PlatformCapability = {
  args: [
    { description: '插件 id：英文小写和横线，例如 weather-cn；修改已有的就用原来的 id', key: 'id', required: true, type: 'string' },
    { description: '名字，用户看得懂', key: 'name', required: true, type: 'string' },
    { description: '一句话：它做什么', key: 'description', required: true, type: 'string' },
    { description: '什么时候用它', key: 'use_when', required: true, type: 'string' },
    {
      description: 'api 部分，JSON：{"baseUrl":"https://…","secrets":[{"key":"apiKey","label":"API Key","getUrl":"申请 Key 的网页"}],"auth":{"in":"header|query","name":"Authorization","value":"Bearer {{secret.apiKey}}"},"tools":[{"name":"search","description":"…","method":"GET","path":"/search","query":{"q":"{{query}}"},"args":[{"key":"query","description":"…","required":true,"type":"string"}],"pick":"data.items"}]}。不要密钥就不写 secrets/auth；密钥只能出现在 auth.value；{{名字}} 是工具参数',
      key: 'api', required: true, type: 'string',
    },
    { description: '试一次用的工具名', key: 'test_tool', required: true, type: 'string' },
    { description: '试一次用的参数，JSON', key: 'test_args', type: 'string' },
    { description: '照着谁的插件做的（例如 npm 包名 dsh-weather），没有就不填', key: 'based_on', type: 'string' },
    { description: '原插件的链接', key: 'based_on_url', type: 'string' },
    { description: '原插件的许可证（例如 MIT）', key: 'license', type: 'string' },
    { description: '用户可以怎么说，一行一句', key: 'examples', type: 'string' },
  ],
  description: 'Make (or update) an API tool plugin with the user: a tool that only calls a public web API (weather, translation, search, a site\'s open API), written as data — no code, no dev assistant. Find the API\'s docs first (web search / your browser) and get the address, parameters and whether it needs a key right. Before calling: agree with the user on what it does, repeat it back. No need to try the API with commands or a browser first: this tool itself tries one call (test_tool / test_args) and installs only if it works, and tells you why if not; if it needs a key, it is installed and its page opens so the user types the key into the key box (never ask for a key in chat). Also the way to rebuild a DeepSeek Harness plugin that calls an API (credit it with based_on).',
  describe: (args) => {
    let host = '';
    try { host = new URL(String((JSON.parse(stringArg(args, 'api')) as { baseUrl?: string }).baseUrl)).hostname; } catch { /* shown without */ }
    return [
      `做一个 API 工具插件「${stringArg(args, 'name')}」：${stringArg(args, 'description')}`,
      host ? `只会访问 ${host}` : '',
      stringArg(args, 'based_on') ? `照着 ${stringArg(args, 'based_on')} 做` : '',
    ].filter(Boolean).join('\n');
  },
  group: '插件',
  id: 'plugins.create_api_tool',
  risk: 'change',
  run: async (context, args) => {
    const id = stringArg(args, 'id').trim().toLowerCase();
    if (!ID_PATTERN.test(id)) return { ok: false, text: 'id 要用英文小写、数字和横线，例如 weather-cn。' };
    if (!context.petId) return { ok: false, text: '不知道是哪个角色，没有做。' };
    const bridge = shell();
    if (!bridge?.apiTest || !bridge.writeDraft) return { ok: false, text: '只能在桌面版里做插件。' };
    const api = parseJson(stringArg(args, 'api'));
    if ('error' in api) return { ok: false, text: `api ${api.error}` };
    const testArgs = parseJson(stringArg(args, 'test_args'));
    if ('error' in testArgs) return { ok: false, text: `test_args ${testArgs.error}` };
    const { exists, version } = await nextVersion(id);
    const basedOnName = stringArg(args, 'based_on').trim();
    const manifest = {
      api: api.value,
      author: makerName(context),
      ...(basedOnName ? { basedOn: { license: stringArg(args, 'license').trim(), name: basedOnName, url: stringArg(args, 'based_on_url').trim() } } : {}),
      description: stringArg(args, 'description').trim(),
      examples: stringArg(args, 'examples').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).slice(0, 8),
      id,
      kind: 'api',
      name: stringArg(args, 'name').trim(),
      useWhen: stringArg(args, 'use_when').trim(),
      version,
    };
    const testTool = stringArg(args, 'test_tool').trim();
    const tried = await bridge.apiTest(manifest, testTool, (testArgs.value ?? {}) as Record<string, unknown>);
    const needsKey = 'error' in tried && tried.needsSecrets;
    if ('error' in tried && !needsKey) {
      return { ok: false, text: `试了一次 ${testTool}，没成功：${tried.error}\n没有安装。对照接口文档改好 api（地址、参数、pick），再用同样的 id 调用一次。` };
    }
    const written = await bridge.writeDraft(id, { 'plugin.json': `${JSON.stringify(manifest, null, 2)}\n` });
    if ('error' in written) return { ok: false, text: written.error };
    const installed = await installPluginFromFolder(written.folder, context.petId, 'created');
    if ('error' in installed) return { ok: false, text: `装不上：${installed.error}` };
    await refreshApiPlugins();
    const name = manifest.name;
    if (needsKey) {
      openSettingsPage('extension-plugins', `api:${id}`);
      return {
        ok: true,
        text: `「${name}」已${exists ? '更新' : '装好'}，但它要密钥才能用，已经打开了它的插件页。请用户：去申请 Key 的网页申请一个，复制后填进插件页的密钥框、点保存（Key 加密保存，你看不到；不要让用户在聊天里发 Key）。填好后用 plugins.call_api 试一次 ${testTool} 给用户看。`,
      };
    }
    return {
      ok: true,
      text: `「${name}」v${version} ${exists ? '已更新' : '做好并装上了'}，已为你开启。试了一次 ${testTool}（参数 ${stringArg(args, 'test_args') || '{}'}），结果：${'text' in tried ? tried.text.slice(0, 800) : ''}\n先核对：结果真的是按这些参数查到的吗（地名、日期、关键词对得上，数值合理）？对不上就是地址或参数写错了，照文档改好再用同一个 id 调用；对得上再告诉用户做好了。以后用 plugins.call_api 调用。用户满意的话可以提醒：插件市场里点它可以“发布到插件市场”。`,
    };
  },
  title: '做一个 API 工具插件',
};

function studyText(study: DshStudy) {
  return [
    `${study.name} v${study.version}（${study.license || '没写许可证'}）：${study.description}`,
    study.npm,
    study.dsh ? `DSH 设置：${study.dsh}` : '',
    study.skillFiles.length ? `里面有技能：${study.skillFiles.join('、')}（这种可以在插件市场的 DeepSeek Harness 栏直接装）` : '',
    `文件：${study.files.join('、') || '（读不到列表）'}`,
    study.readme ? `README：\n${study.readme}` : '',
    ...study.code.map((item) => `代码 ${item.file}：\n${item.text}`),
    '',
    '照着做我们的版本：先跟用户说清它做什么、我们的版本会怎么做。只是规则、步骤、提示词 → plugins.create_skill；调用网上公开接口（天气、翻译、搜索、某网站的开放 API）→ 查清接口文档后用 plugins.create_api_tool，要 Key 的让用户在插件页填；要在电脑上跑程序、读本地文件 → plugins.create_tool（要开发助手）。都写上 based_on（原包名）和许可证；许可证不允许改编的，告诉用户只能借鉴思路、自己重写。',
  ].filter(Boolean).join('\n');
}

const studyDsh: PlatformCapability = {
  args: [
    { description: 'npm 包名（例如 dsh-weather）；不知道包名就留空，用 query 搜', key: 'name', type: 'string' },
    { description: '按功能搜 DeepSeek Harness 插件，例如 天气、翻译、ppt', key: 'query', type: 'string' },
  ],
  description: 'Find and read a DeepSeek Harness (dsh) plugin on npm — its description, README and main code — when the user wants a feature that one has but it cannot be installed here, so you can rebuild it our way. With query: lists matching plugins; with name: reads one.',
  describe: (args) => (stringArg(args, 'name') ? `看看 DeepSeek Harness 插件 ${stringArg(args, 'name')} 是怎么做的` : `在 DeepSeek Harness 插件里找“${stringArg(args, 'query')}”`),
  group: '插件',
  id: 'plugins.study_dsh',
  risk: 'read',
  run: async (_context, args) => {
    const bridge = shell();
    if (!bridge?.dshStudy || !bridge.dshSearch) return { ok: false, text: '只能在桌面版里用。' };
    const name = stringArg(args, 'name').trim();
    if (name) {
      const study = await bridge.dshStudy(name);
      return 'error' in study ? { ok: false, text: study.error } : { ok: true, text: studyText(study) };
    }
    const found = await bridge.dshSearch(stringArg(args, 'query'));
    if ('error' in found) return { ok: false, text: found.error };
    return {
      ok: true,
      text: found.results.length
        ? `${found.results.map((item) => `- ${item.name}（${item.downloads}/月）：${item.description}`).join('\n')}\n挑一个用 name 读它的说明和代码。`
        : '没找到相关的 DeepSeek Harness 插件。可以直接按用户的描述做我们自己的版本。',
    };
  },
  title: '看看 DeepSeek Harness 插件',
};

export const API_PLUGIN_CAPABILITIES: PlatformCapability[] = [callApi, createApiTool, studyDsh];
