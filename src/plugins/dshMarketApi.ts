import { PLUGIN_MARKET_API_URL } from './pluginMarketApi';
import { activatePluginPackage, type PluginPackageManifest } from './pluginPackages';

// DeepSeek Harness (dsh) plugins through our plugin market (services/plugin-market/dsh.mjs):
// the catalog, a package's skills, and installing one skill as our own skill plugin. The Worker
// packs the skill; the main process checks the zip against the sha256 the Worker gave before
// anything is written (the same path as our own market's plugins).

export type DshPluginKind = 'skills' | 'skills-partial' | 'dsh-only';

export interface DshPlugin {
  description: string;
  downloads: number;
  homepage: string;
  keywords: string[];
  kind: DshPluginKind;
  name: string;
  npm: string;
  skillCount: number;
  version: string;
}

export interface DshSkill { description: string; folder: string; index: number; name: string }

export const DSH_KIND_LABELS: Record<DshPluginKind, string> = {
  'dsh-only': '需要 DSH 才能用',
  skills: '可以安装',
  'skills-partial': '能装其中的技能',
};

export const DSH_KIND_NOTES: Record<DshPluginKind, string> = {
  'dsh-only': '这是 DeepSeek Harness 的代码插件，只能在 DSH 里运行，这里装不了。',
  skills: '这是纯技能包，技能可以直接装来用。',
  'skills-partial': '它的技能可以装来用，但原插件里的专用工具或页面这里没有。',
};

const dshCache: { at: number; items: DshPlugin[]; scanned: number; total: number } = { at: 0, items: [], scanned: 0, total: 0 };
const CACHE_MS = 5 * 60_000;

async function getJson<T>(path: string): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const response = await fetch(`${PLUGIN_MARKET_API_URL}${path}`, { signal: AbortSignal.timeout(30_000) });
    if (response.status === 429) return { error: '刷新太频繁了，过一分钟再试。', ok: false };
    if (response.status === 409) return { error: '这个插件只能在 DeepSeek Harness 里用。', ok: false };
    if (!response.ok) return { error: `插件市场暂时打不开（${response.status}）。`, ok: false };
    return { ok: true, value: await response.json() as T };
  } catch {
    return { error: '连不上插件市场：检查网络，国内网络可能需要代理。', ok: false };
  }
}

export async function fetchDshPlugins(force = false) {
  if (!force && dshCache.items.length && Date.now() - dshCache.at < CACHE_MS) return { items: dshCache.items, ok: true as const, refreshing: false, scanned: dshCache.scanned, total: dshCache.total };
  const result = await getJson<{ items?: DshPlugin[]; refreshing?: boolean; scanned?: number; total?: number }>('/dsh/plugins');
  if ('error' in result) return { error: result.error, ok: false as const };
  // Only installable ones are shown (the Worker lists only those; older Workers sent all).
  const items = (Array.isArray(result.value.items) ? result.value.items : []).filter((item) => item.kind !== 'dsh-only');
  const scanned = Number(result.value.scanned) || 0; const total = Number(result.value.total) || 0;
  Object.assign(dshCache, { at: Date.now(), items, scanned, total });
  return { items, ok: true as const, refreshing: Boolean(result.value.refreshing), scanned, total };
}

export async function fetchDshSkills(name: string) {
  const result = await getJson<{ skills?: DshSkill[]; totalSkills?: number }>(`/dsh/plugins/${encodeURIComponent(name)}`);
  if ('error' in result) return { error: result.error, ok: false as const };
  return { ok: true as const, skills: Array.isArray(result.value.skills) ? result.value.skills : [], total: Number(result.value.totalSkills) || 0 };
}

/** Every word of the query in the name, description or keywords. */
export function matchesDshQuery(plugin: DshPlugin, query: string) {
  const haystack = [plugin.name, plugin.description, ...plugin.keywords].join(' ').normalize('NFKC').toLowerCase();
  return query.normalize('NFKC').toLowerCase().split(/\s+/u).filter(Boolean).every((word) => haystack.includes(word));
}

export function canInstallDsh(plugin: Pick<DshPlugin, 'kind'>) {
  return plugin.kind !== 'dsh-only';
}

/** Installs one skill of a dsh package as our skill plugin, on for this character. */
export async function installDshSkill(name: string, skill: Pick<DshSkill, 'index'>, petId: string) {
  const bridge = window.desktopPetShell?.plugins;
  if (!bridge?.installMarket) return { error: '当前环境不能安装插件（需要桌面版）。', ok: false as const };
  const packed = await getJson<{ sha256: string; url: string }>(`/dsh/skills/${encodeURIComponent(name)}/${skill.index}/package`);
  if ('error' in packed) return { error: packed.error, ok: false as const };
  const result = await bridge.installMarket(`${PLUGIN_MARKET_API_URL}${packed.value.url}`, packed.value.sha256);
  return activatePluginPackage(result as { ok: true; manifest: PluginPackageManifest } | { ok: false; error: string }, petId, 'market');
}
