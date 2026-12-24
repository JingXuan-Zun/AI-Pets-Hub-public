import { PRODUCTIVITY_CAPABILITIES } from '../productivity/productivityCapabilities';
import { BUILTIN_PLATFORM_CAPABILITIES } from './builtinPlatformCapabilities';
import { CARE_CAPABILITIES } from './careCapabilities';
import { DATA_CAPABILITIES } from './dataCapabilities';
import { DISPLAY_SETTINGS_CAPABILITIES } from './displaySettingsCapabilities';
import { BACKGROUND_TASK_CAPABILITIES } from './backgroundTaskCapabilities';
import { CHAT_SESSION_CAPABILITIES } from '../chat-sessions/chatSessionCapabilities';
import { WEB_LEARNING_CAPABILITIES } from '../web-learning/webLearningCapabilities';
import { SETTINGS_MANIFEST_CAPABILITIES } from './settingsManifestCapabilities';
import { WEIXIN_CAPABILITIES } from '../weixin-bridge/weixinCapabilities';
import { IMAGE_CAPABILITIES } from './imageCapabilities';
import { IMAGE_SEND_CAPABILITIES } from './imageSendCapabilities';
import { KNOWLEDGE_CAPABILITIES } from './knowledgeCapabilities';
import { PET_ROSTER_CAPABILITIES } from './petRosterCapabilities';
import { VOICE_CONTROL_CAPABILITIES } from './voiceControlCapabilities';
import { WEATHER_CAPABILITIES } from './weatherCapabilities';
import { WORK_TASK_CAPABILITIES } from '../work-tasks/workTaskCapabilities';
import { SELF_CHECK_CAPABILITIES } from '../self-check/selfCheckCapability';
import { INCIDENT_CAPABILITIES } from '../incidents/incidentCapabilities';
import { VIDEO_CLIP_CAPABILITIES } from './videoClipCapabilities';
import { DEV_AGENT_CAPABILITIES } from '../dev-agent/devAgentCapability';
import { isCapabilityEnabledForPet } from '../plugins/pluginCapabilityAccess';
import { PLUGIN_CAPABILITIES } from '../plugins/pluginCapabilities';
import { REPORT_CAPABILITIES } from '../reports/reportCapabilities';
import type {
  PlatformCapability,
  PlatformCapabilityArgs,
  PlatformCapabilityContext,
  PlatformCapabilityResult,
} from './platformCapabilityTypes';
import { CAPABILITY_GAP_CAPABILITIES } from '../capability-gaps/capabilityGapCapabilities';
import { POWER_CAPABILITIES } from './powerCapabilities';
import { BRIGHTNESS_CAPABILITIES } from './brightnessCapabilities';
import { CLIPBOARD_CAPABILITIES } from './clipboardCapabilities';
import { COMPUTER_STATUS_CAPABILITIES } from './computerStatusCapabilities';
import { MEDIA_CAPABILITIES } from './mediaCapabilities';
import { PROGRAM_END_CAPABILITIES } from './programEndCapabilities';
import { PROGRAM_MANAGE_CAPABILITIES } from './programManageCapabilities';
import { SCREEN_RECORD_CAPABILITIES } from './screenRecordCapabilities';
import { SCREEN_SETTINGS_CAPABILITIES } from './screenSettingsCapabilities';
import { SYSTEM_CONTROL_CAPABILITIES } from './systemControlCapabilities';
import { VOLUME_CAPABILITIES } from './volumeCapabilities';
import { UNLOCK_CAPABILITIES } from './unlockCapabilities';

const capabilities = new Map<string, PlatformCapability>(
  [...BUILTIN_PLATFORM_CAPABILITIES, ...CARE_CAPABILITIES, ...DATA_CAPABILITIES, ...DISPLAY_SETTINGS_CAPABILITIES, ...IMAGE_CAPABILITIES, ...IMAGE_SEND_CAPABILITIES, ...BACKGROUND_TASK_CAPABILITIES, ...CHAT_SESSION_CAPABILITIES, ...WEB_LEARNING_CAPABILITIES, ...SETTINGS_MANIFEST_CAPABILITIES, ...WEIXIN_CAPABILITIES, ...KNOWLEDGE_CAPABILITIES, ...PET_ROSTER_CAPABILITIES, ...VIDEO_CLIP_CAPABILITIES, ...PRODUCTIVITY_CAPABILITIES, ...WEATHER_CAPABILITIES, ...VOICE_CONTROL_CAPABILITIES, ...WORK_TASK_CAPABILITIES, ...SELF_CHECK_CAPABILITIES, ...INCIDENT_CAPABILITIES, ...DEV_AGENT_CAPABILITIES, ...REPORT_CAPABILITIES, ...CAPABILITY_GAP_CAPABILITIES, ...POWER_CAPABILITIES, ...VOLUME_CAPABILITIES, ...MEDIA_CAPABILITIES, ...BRIGHTNESS_CAPABILITIES, ...PROGRAM_END_CAPABILITIES, ...CLIPBOARD_CAPABILITIES, ...COMPUTER_STATUS_CAPABILITIES, ...SYSTEM_CONTROL_CAPABILITIES, ...SCREEN_SETTINGS_CAPABILITIES, ...PROGRAM_MANAGE_CAPABILITIES, ...SCREEN_RECORD_CAPABILITIES, ...UNLOCK_CAPABILITIES, ...PLUGIN_CAPABILITIES].map((capability) => [capability.id, capability]),
);

/** Plugins add their capabilities here; ids must be unique. */
export function registerPlatformCapability(capability: PlatformCapability) {
  if (capabilities.has(capability.id)) throw new Error(`Platform capability already registered: ${capability.id}`);
  capabilities.set(capability.id, capability);
}

export function listPlatformCapabilities() {
  return [...capabilities.values()];
}

export function getPlatformCapability(id: string) {
  return capabilities.get(id.trim()) ?? null;
}

export function readPlatformCapabilityCall(input: { args?: PlatformCapabilityArgs; capability?: string } | undefined) {
  const id = typeof input?.capability === 'string' ? input.capability.trim() : '';
  const args = input?.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
  return { args, capability: id ? getPlatformCapability(id) : null, id };
}

/** One line per capability for planner and router prompts. */
export function formatPlatformCapabilityCatalog() {
  return listPlatformCapabilities().map((capability) => {
    const args = capability.args.map((arg) => `${arg.key}${arg.required ? '' : '?'}:${arg.enumValues?.join('|') ?? arg.type}`).join(', ');
    return `${capability.id}(${args}) [${capability.risk}] ${capability.description}`;
  });
}

export async function runPlatformCapability(
  context: PlatformCapabilityContext,
  input: { args?: PlatformCapabilityArgs; capability?: string } | undefined,
): Promise<PlatformCapabilityResult & { capabilityId: string }> {
  const { args, capability, id } = readPlatformCapabilityCall(input);
  if (capability && !isCapabilityEnabledForPet(capability.id, context.petId)) {
    return { capabilityId: capability.id, ok: false, text: `${capability.title}所在的插件没有给这个角色开启，可以在 设置 → 扩展 → 插件市场 里打开。` };
  }
  if (!capability) {
    return {
      capabilityId: id,
      ok: false,
      text: `没有叫“${id || '（空）'}”的平台能力。可用的有：${listPlatformCapabilities().map((entry) => entry.id).join('、')}。`,
    };
  }
  try {
    return { ...(await capability.run(context, args)), capabilityId: capability.id };
  } catch (error) {
    return { capabilityId: capability.id, ok: false, text: `${capability.title}失败：${error instanceof Error ? error.message : String(error)}` };
  }
}
