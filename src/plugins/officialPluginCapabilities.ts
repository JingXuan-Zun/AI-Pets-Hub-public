import { openSettingsPage } from '../components/chat/hub/settingsPageRequest';
import type { SettingsControlCenterPageId } from '../components/settings/settingsControlCenterNavigation';
import type { PlatformCapability } from '../platform-capabilities/platformCapabilityTypes';
import { normalizeQqBridgeSettings, resolveQqBridgeBlocker } from '../qq-bridge/qqBridgeSettings';
import type { PetConfig } from '../types';
import comfyUiPlugin from './builtin/comfyui.plugin.json';
import devAgentPlugin from './builtin/dev-agent.plugin.json';
import qqBridgePlugin from './builtin/qq-bridge.plugin.json';
import weixinBridgePlugin from './builtin/weixin-bridge.plugin.json';
import { isOfficialPluginInstalled, setOfficialPluginInstalled, type OfficialPluginId } from './officialPlugins';
import { setPluginEnabledForPet } from './pluginRoleAccess';

// The character knows which official plugins are not installed (dev assistant, QQ, WeChat,
// ComfyUI), suggests one when the user's request needs it, installs it after a yes, and walks the
// user through the setup step by step, checking how far it got (user, 2026-11-21).

interface OfficialFile { description: string; id: string; name: string; requires?: Array<{ install: string; name: string }>; settingsPageId?: string; setup?: string[]; useWhen?: string }
const FILES: OfficialFile[] = [devAgentPlugin, qqBridgePlugin, weixinBridgePlugin, comfyUiPlugin] as OfficialFile[];

function stringArg(args: Record<string, unknown>, key: string) {
  return typeof args[key] === 'string' ? (args[key] as string).trim() : '';
}

/** By name (“开发助手”), id (“dev-agent”) or a word of either. */
export function findOfficialPlugin(words: string) {
  const text = words.replace(/^native:/u, '').trim().toLowerCase();
  if (!text) return null;
  return FILES.find((file) => file.id === text || file.name === words.trim())
    ?? FILES.find((file) => file.name.includes(words.trim()) || words.includes(file.name) || text.includes(file.id))
    ?? null;
}

export function officialPluginsToInstall() {
  return FILES.filter((file) => !isOfficialPluginInstalled(file.id));
}

/** One line per plugin she could install, for her tool list (read every time tools are listed). */
export function describeInstallableOfficialPlugins() {
  const left = officialPluginsToInstall();
  return left.length ? left.map((file) => `「${file.name}」${file.useWhen ?? file.description}`).join(' ') : '（官方插件都已经装好了）';
}

async function setupStatus(id: OfficialPluginId, config: PetConfig): Promise<{ done: boolean; lines: string[] }> {
  const settings = config.settings;
  if (id === 'dev-agent') {
    const devAgent = settings.devAgent as { enabled?: boolean; workspaces?: unknown[] };
    const shell = window.desktopPetShell?.devAgent;
    const claude = shell?.status ? await shell.status({ probeLogin: true }).catch(() => null) as { installed?: boolean; loggedIn?: boolean; version?: string } | null : null;
    const lines = [
      claude?.installed ? `Claude Code：已装（${claude.version ?? ''}）${claude.loggedIn ? '，已登录' : '，还没登录 Claude 账号（或在设置里改用兼容接口，比如 DeepSeek 的 Key）'}` : 'Claude Code：还没装（下载页 https://docs.anthropic.com/claude-code ，用户自己装）',
      `开发助手开关：${devAgent?.enabled ? '开着' : '还没打开（设置页里打开）'}`,
      `项目文件夹：${Array.isArray(devAgent?.workspaces) && devAgent.workspaces.length ? `${devAgent.workspaces.length} 个` : '还没添加（设置页里添加要让它改的项目）'}`,
    ];
    return { done: Boolean(claude?.installed && claude.loggedIn && devAgent?.enabled && devAgent.workspaces?.length), lines };
  }
  if (id === 'qq-bridge') {
    const qq = normalizeQqBridgeSettings(settings.qqBridge);
    const blocker = resolveQqBridgeBlocker(qq);
    return { done: !blocker, lines: [blocker ? `还差：${blocker}` : 'QQ 连接已开、QQ 号已填；让用户用手机给机器人小号发条消息试试。', '需要：电脑版 QQ 小号 + NapCat（设置页里有下载按钮和步骤）'] };
  }
  if (id === 'weixin-bridge') {
    const enabled = Boolean((settings.weixinBridge as { enabled?: boolean } | undefined)?.enabled);
    const status = await window.desktopPetShell?.weixin?.status?.().catch(() => null) as { accounts?: Array<{ label?: string; owner?: boolean; state?: string }> } | null;
    const owner = status?.accounts?.find((account) => account.owner);
    return { done: enabled && Boolean(owner), lines: [`微信连接开关：${enabled ? '开着' : '还没打开'}`, owner ? `已登录：${owner.label ?? '用户'}（${owner.state ?? ''}）` : '还没扫码登录：可以用 weixin.login 把登录二维码发给用户扫'] };
  }
  const comfy = settings.comfyUi as { serverUrl?: string; workflows?: unknown[] };
  const count = Array.isArray(comfy?.workflows) ? comfy.workflows.length : 0;
  return { done: count > 0, lines: [`ComfyUI 地址：${comfy?.serverUrl ?? '未填'}（要先在电脑上打开 ComfyUI）`, count ? `已导入 ${count} 个工作流` : '还没导入工作流（设置页里导入一个 ComfyUI 工作流文件）'] };
}

const installOfficial: PlatformCapability = {
  args: [{ description: 'Which official plugin (its name, e.g. 开发助手).', key: 'name', required: true, type: 'string' }],
  // Read every time tools are listed, so she always knows what is still not installed.
  get description() {
    return `Install an official plugin that ships with the app but is not installed yet. Not installed now: ${describeInstallableOfficialPlugins()} When the user wants something one of these does (e.g. change code / build a tool that needs code → 开发助手; chat from the phone → QQ or 微信连接; make pictures → ComfyUI), say which plugin it needs and what the user must prepare, and install only after they agree. Afterwards guide the setup one step at a time and check progress with plugins.setup_status.`;
  },
  describe: (args) => `安装官方插件「${findOfficialPlugin(stringArg(args, 'name'))?.name ?? stringArg(args, 'name')}」，然后打开它的设置页一步步设置`,
  group: '插件',
  id: 'plugins.install_official',
  risk: 'change',
  run: (context, args) => {
    const file = findOfficialPlugin(stringArg(args, 'name'));
    if (!file) return { ok: false, text: `没有这个官方插件。可以装的：${describeInstallableOfficialPlugins()}` };
    const already = isOfficialPluginInstalled(file.id);
    setOfficialPluginInstalled(file.id, true);
    if (context.petId) setPluginEnabledForPet(`native:${file.id}`, context.petId, true);
    if (file.settingsPageId) openSettingsPage(file.settingsPageId as SettingsControlCenterPageId);
    return {
      ok: true,
      text: [
        `${already ? '本来就装着' : '已安装'}「${file.name}」，并打开了它的设置页。`,
        file.requires?.length ? `需要先准备：${file.requires.map((item) => `${item.name}${item.install ? `（${item.install}）` : ''}`).join('；')}` : '',
        file.setup?.length ? `设置步骤：${file.setup.map((step, index) => `${index + 1}. ${step}`).join(' ')}` : '',
        '现在一步一步带用户做：每次只说下一步做什么、点哪里；登录、密码、Key 让用户自己填。做完一步用 plugins.setup_status 看进度再说下一步。',
      ].filter(Boolean).join('\n'),
    };
  },
  title: '安装官方插件',
};

const setupStatusCapability: PlatformCapability = {
  args: [{ description: 'Which official plugin (its name, e.g. 开发助手).', key: 'name', required: true, type: 'string' }],
  description: 'How far the setup of an official plugin got (dev assistant: Claude Code installed / logged in, switch, project folders; QQ; WeChat login; ComfyUI workflows), so you can tell the user the next step.',
  describe: (args) => `查看「${findOfficialPlugin(stringArg(args, 'name'))?.name ?? stringArg(args, 'name')}」设置到哪一步了`,
  group: '插件',
  id: 'plugins.setup_status',
  risk: 'read',
  run: async (context, args) => {
    const file = findOfficialPlugin(stringArg(args, 'name'));
    if (!file) return { ok: false, text: '没有这个官方插件。' };
    if (!isOfficialPluginInstalled(file.id)) return { ok: true, text: `「${file.name}」还没装。用户同意后用 plugins.install_official 装上。` };
    const status = await setupStatus(file.id as OfficialPluginId, context.configRef.current);
    return { ok: true, text: [`「${file.name}」${status.done ? '已经设置好了，可以用了。' : '还没设置完：'}`, ...status.lines].join('\n') };
  },
  title: '官方插件设置进度',
};

export const OFFICIAL_PLUGIN_CAPABILITIES: PlatformCapability[] = [installOfficial, setupStatusCapability];
