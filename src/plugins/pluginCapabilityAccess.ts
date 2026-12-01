import { isPluginEnabledForPet } from './pluginRoleAccess';
import comfyUiPlugin from './builtin/comfyui.plugin.json';
import devAgentPlugin from './builtin/dev-agent.plugin.json';
import taskReportPlugin from './builtin/task-report.plugin.json';
import webLearningPlugin from './builtin/web-learning.plugin.json';
import weixinBridgePlugin from './builtin/weixin-bridge.plugin.json';
import { isOfficialPluginInstalled } from './officialPlugins';

// Platform capabilities that belong to a built-in plugin. A character the plugin is turned off
// for neither sees nor can run them. Kept apart from the catalog so the capability registry
// can import it without pulling in the MCP and skill modules.
const CAPABILITY_PLUGINS: Record<string, string> = Object.fromEntries(
  [comfyUiPlugin, devAgentPlugin, taskReportPlugin, webLearningPlugin, weixinBridgePlugin].flatMap((plugin) => (plugin.capabilityIds ?? []).map((capabilityId) => [capabilityId, `native:${plugin.id}`])),
);

export function isCapabilityEnabledForPet(capabilityId: string, petId: string | null | undefined) {
  const pluginId = CAPABILITY_PLUGINS[capabilityId];
  // An official plugin not installed yet: its tools do not exist for anyone.
  return !pluginId || (isOfficialPluginInstalled(pluginId) && isPluginEnabledForPet(pluginId, petId, true));
}

export function isMcpServerEnabledForPet(serverId: string, petId: string | null | undefined) {
  return isPluginEnabledForPet(`mcp:${serverId}`, petId, true);
}
