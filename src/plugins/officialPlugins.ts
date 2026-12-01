import { useSyncExternalStore } from 'react';
import type { PetConfig } from '../types';

// Official plugins that need something prepared (2026-11-21, user: built in, many users never
// found them): the dev assistant, QQ, WeChat and ComfyUI are not installed by default. The user
// installs one in the plugin market, or the character suggests it when a request needs it and
// walks them through the setup. The code ships with the app, so installing is instant.
// Until installed, the plugin's tools and settings are hidden everywhere.
//
// The state lives in localStorage like the per-character plugin switches (every window reads it
// at once). On the first start after the update, whatever the user had already set up counts
// as installed, so nothing they use disappears.

export const OFFICIAL_PLUGIN_IDS = ['dev-agent', 'qq-bridge', 'weixin-bridge', 'comfyui'] as const;
export type OfficialPluginId = typeof OFFICIAL_PLUGIN_IDS[number];

const STORAGE_KEY = 'desktop-pet.official-plugins.v1';
const listeners = new Set<() => void>();

type Record_ = { installed: Partial<Record<OfficialPluginId, boolean>> };
let cache: Record_ | null | undefined;

function storage() {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

function read(): Record_ | null {
  if (cache !== undefined) return cache;
  try {
    const parsed = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? 'null') as Record_ | null;
    cache = parsed && typeof parsed.installed === 'object' ? parsed : null;
  } catch {
    cache = null;
  }
  return cache;
}

function write(next: Record_) {
  cache = next;
  try { storage()?.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* kept in memory */ }
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    cache = undefined;
    listeners.forEach((listener) => listener());
  });
}

/** Each official plugin's settings page (settings that live there are hidden until it is installed). */
export const OFFICIAL_PLUGIN_PAGES: Record<string, OfficialPluginId> = {
  'platform-dev-agent': 'dev-agent',
  'platform-qq': 'qq-bridge',
  'platform-weixin': 'weixin-bridge',
  'platform-workflow': 'comfyui',
};

export function isOfficialPluginId(id: string): id is OfficialPluginId {
  return (OFFICIAL_PLUGIN_IDS as readonly string[]).includes(id.replace(/^native:/u, ''));
}

/**
 * Installed? Not official = always. Before the first-start check ran (no record yet) also yes,
 * so nothing vanishes for a moment while the app starts.
 */
export function isOfficialPluginInstalled(id: string) {
  const plain = id.replace(/^native:/u, '');
  if (!isOfficialPluginId(plain)) return true;
  const record = read();
  return record ? record.installed[plain] === true : true;
}

/** What the user had already set up before official plugins existed. */
export function inferInstalledOfficialPlugins(settings: PetConfig['settings']): Record<OfficialPluginId, boolean> {
  const devAgent = settings.devAgent as { enabled?: boolean; workspaces?: unknown[] } | undefined;
  const qq = settings.qqBridge as { enabled?: boolean; ownerQq?: string } | undefined;
  const comfyUi = settings.comfyUi as { workflows?: unknown[] } | undefined;
  return {
    comfyui: Array.isArray(comfyUi?.workflows) && comfyUi.workflows.length > 0,
    'dev-agent': Boolean(devAgent?.enabled) || (Array.isArray(devAgent?.workspaces) && devAgent.workspaces.length > 0),
    'qq-bridge': Boolean(qq?.enabled) || Boolean(qq?.ownerQq?.trim()),
    'weixin-bridge': Boolean((settings.weixinBridge as { enabled?: boolean } | undefined)?.enabled),
  };
}

/** First start after the update: records what was already in use. Later calls change nothing. */
export function ensureOfficialPluginsRecorded(settings: PetConfig['settings']) {
  if (read()) return false;
  write({ installed: inferInstalledOfficialPlugins(settings) });
  return true;
}

export function setOfficialPluginInstalled(id: string, installed: boolean) {
  const plain = id.replace(/^native:/u, '');
  if (!isOfficialPluginId(plain)) return;
  const current = read() ?? { installed: {} };
  write({ installed: { ...current.installed, [plain]: installed } });
}

/** Uninstalling also switches the feature off in the config (the QQ / WeChat connection stops). */
export function withOfficialPluginOff(config: PetConfig, id: string): PetConfig {
  const plain = id.replace(/^native:/u, '');
  const settings = config.settings;
  if (plain === 'qq-bridge') return { ...config, settings: { ...settings, qqBridge: { ...settings.qqBridge, enabled: false } } };
  if (plain === 'weixin-bridge') return { ...config, settings: { ...settings, weixinBridge: { ...settings.weixinBridge, enabled: false } } };
  if (plain === 'dev-agent') return { ...config, settings: { ...settings, devAgent: { ...settings.devAgent, enabled: false } } };
  return config;
}

export function subscribeOfficialPlugins(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Changes whenever an official plugin is installed or removed (for components). */
export function useOfficialPluginsVersion() {
  return useSyncExternalStore(subscribeOfficialPlugins, () => JSON.stringify(read()), () => JSON.stringify(read()));
}

/** Tests only. */
export function resetOfficialPlugins() {
  cache = undefined;
  try { storage()?.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
