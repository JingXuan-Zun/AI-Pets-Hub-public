const { execFileAsync } = require('./appLauncher/processBridge.cjs');
const { createPowerShellExecutor } = require('./appLauncher/powerShellExecutor.cjs');

// The computer's own volume (12-24, user, from the phone: "帮我把电脑关静音" — she could not: there
// was no tool, and she tried commands instead). Windows Core Audio on the default output device:
// what the speaker icon in the taskbar shows. Nothing here can lose anything, so no card.
// DESKTOP_PET_POWER_DRY_RUN=1 (test copies): only reads, never changes the user's sound.

const TIMEOUT_MS = 8000;

const INTEROP = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetEndpointVolume {
  int RegisterControlChangeNotify(IntPtr notify);
  int UnregisterControlChangeNotify(IntPtr notify);
  int GetChannelCount(out uint count);
  int SetMasterVolumeLevel(float level, ref Guid context);
  int SetMasterVolumeLevelScalar(float level, ref Guid context);
  int GetMasterVolumeLevel(out float level);
  int GetMasterVolumeLevelScalar(out float level);
  int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
  int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
  int GetChannelVolumeLevel(uint channel, out float level);
  int GetChannelVolumeLevelScalar(uint channel, out float level);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetAudioDevice {
  int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetAudioDevices {
  int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
  int GetDefaultAudioEndpoint(int flow, int role, out IDesktopPetAudioDevice device);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class DesktopPetAudioDevicesClass { }
public static class DesktopPetVolume {
  static IDesktopPetEndpointVolume Open() {
    IDesktopPetAudioDevice device;
    Marshal.ThrowExceptionForHR(((IDesktopPetAudioDevices)new DesktopPetAudioDevicesClass()).GetDefaultAudioEndpoint(0, 1, out device));
    Guid iid = typeof(IDesktopPetEndpointVolume).GUID;
    object volume;
    Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out volume));
    return (IDesktopPetEndpointVolume)volume;
  }
  public static int Level() { float level; Marshal.ThrowExceptionForHR(Open().GetMasterVolumeLevelScalar(out level)); return (int)Math.Round(level * 100); }
  public static bool Muted() { bool muted; Marshal.ThrowExceptionForHR(Open().GetMute(out muted)); return muted; }
  public static void SetLevel(int percent) { Guid context = Guid.Empty; Marshal.ThrowExceptionForHR(Open().SetMasterVolumeLevelScalar(percent / 100f, ref context)); }
  public static void SetMuted(bool muted) { Guid context = Guid.Empty; Marshal.ThrowExceptionForHR(Open().SetMute(muted, ref context)); }
}
"@
`;

const REPORT = '@{ level = [DesktopPetVolume]::Level(); muted = [DesktopPetVolume]::Muted() } | ConvertTo-Json -Compress';

/** The change to make, given how the sound is now; null: nothing to change (only a look). */
function planVolumeChange(request, now) {
  const clamp = (value) => Math.min(100, Math.max(0, Math.round(value)));
  const step = Number.isFinite(Number(request.percent)) && Number(request.percent) > 0 ? Number(request.percent) : 10;
  switch (request.action) {
    case 'status': return null;
    case 'mute': return { muted: true };
    case 'unmute': return { muted: false };
    // A volume the user asks for is one they want to hear: muted sound comes back with it.
    case 'set': return { level: clamp(Number(request.percent)), muted: false };
    case 'up': return { level: clamp(now.level + step), muted: false };
    case 'down': return { level: clamp(now.level - step) };
    default: return undefined;
  }
}

function changeScript(change) {
  return [
    typeof change.level === 'number' ? `[DesktopPetVolume]::SetLevel(${change.level})` : '',
    typeof change.muted === 'boolean' ? `[DesktopPetVolume]::SetMuted($${change.muted})` : '',
  ].filter(Boolean).join('\n');
}

function createVolumeControlService({ log, platform = process.platform, dryRun = process.env.DESKTOP_PET_POWER_DRY_RUN === '1', runScript } = {}) {
  const run = runScript ?? createPowerShellExecutor({ execFileAsync }).runPowerShellScript;

  async function state(script = '') {
    const parsed = JSON.parse(String(await run(`$ErrorActionPreference = 'Stop'\n${INTEROP}\n${script}\n${REPORT}`, TIMEOUT_MS)).trim());
    return { level: Number(parsed.level), muted: Boolean(parsed.muted) };
  }

  async function control(request = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (request.action === 'set' && (request.percent === undefined || request.percent === null || !Number.isFinite(Number(request.percent)))) return { error: '要设成多少没有说。', ok: false };
    try {
      const before = await state();
      const change = planVolumeChange(request, before);
      if (change === undefined) return { error: `不支持的动作：${request.action}`, ok: false };
      if (!change || dryRun) return { before, dryRun, ok: true, ...before };
      // Read back after the change: she reports what the computer says, not what she asked for.
      const after = await state(changeScript(change));
      log?.('volume', { action: request.action, level: after.level, muted: after.muted });
      const reached = (change.muted === undefined || after.muted === change.muted)
        && (change.level === undefined || Math.abs(after.level - change.level) <= 2);
      return reached ? { before, ok: true, ...after } : { before, error: '电脑没有接受这次改动。', ok: false, ...after };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), ok: false };
    }
  }

  return { control };
}

module.exports = { changeScript, createVolumeControlService, planVolumeChange };
