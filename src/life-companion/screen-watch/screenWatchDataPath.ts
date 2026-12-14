// Where a screen-watch picture goes (12-12 outside review: it said "only on this machine" while a
// cloud vision model gets every picture). Shown under the 让角色看屏幕 switch, from the user's own
// vision settings: a model on this machine or the home network keeps the picture inside, anything
// else is a cloud service that receives it.
import type { PetConfig } from '../../types';
import { resolveOpenAICompatibleVisionModelSettings, resolveVisionModelSettings } from '../../visionModelSettings';

export type ScreenWatchDataPath =
  | { kind: 'off' }
  | { kind: 'local'; host: string }
  | { kind: 'cloud'; host: string };

/** localhost, 127.x, ::1, private LAN ranges and *.local. */
export function isLocalNetworkHost(host: string) {
  const name = host.toLowerCase().replace(/^\[|\]$/gu, '');
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name === '::1') return true;
  const parts = name.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function hostOf(url: string | undefined) {
  try {
    return url?.trim() ? new URL(/^[a-z]+:\/\//iu.test(url.trim()) ? url.trim() : `http://${url.trim()}`).hostname : '';
  } catch {
    return '';
  }
}

export function resolveScreenWatchDataPath(settings: PetConfig['settings']): ScreenWatchDataPath {
  const vision = resolveVisionModelSettings(settings);
  if (vision.disabled) return { kind: 'off' };
  if (vision.provider !== 'openai') return { host: 'Google Gemini', kind: 'cloud' };
  const host = hostOf(resolveOpenAICompatibleVisionModelSettings(settings).apiUrl);
  if (!host) return { kind: 'off' };
  return isLocalNetworkHost(host) ? { host, kind: 'local' } : { host, kind: 'cloud' };
}

export function describeScreenWatchDataPath(path: ScreenWatchDataPath) {
  if (path.kind === 'off') return '画面去向：视觉模型还没设置好，现在不会发出任何画面。';
  if (path.kind === 'local') return `画面去向：每次看到的画面只发给你本机或局域网里的视觉模型（${path.host}），不经过外网。`;
  return `画面去向：每次看到的画面会发给云端视觉模型（${path.host}）识别，由这家服务商处理。聊天记录、记忆和设置仍只存在本机。不想让画面出去，可以在视觉设置里换成本机的视觉模型，或者不开这个开关。`;
}
