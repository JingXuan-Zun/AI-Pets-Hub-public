const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// The volume of one program ("只把浏览器的声音关小"), the microphone, and connecting Bluetooth
// headphones that were paired before (12-25). What the volume mixer and the sound page show.

const INTEROP = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSoundDevice { int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result); int OpenPropertyStore(int access, out IDesktopPetSoundProperties store); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int state); }
[StructLayout(LayoutKind.Sequential)] public struct DesktopPetSoundKey { public Guid Format; public int Id; }
[StructLayout(LayoutKind.Sequential)] public struct DesktopPetSoundValue { public ushort Kind; public ushort A; public ushort B; public ushort C; public IntPtr Value; public IntPtr Rest; }
[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSoundProperties { int GetCount(out int count); int GetAt(int index, out DesktopPetSoundKey key); int GetValue(ref DesktopPetSoundKey key, out DesktopPetSoundValue value); }
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSoundDevices { int GetCount(out int count); int Item(int index, out IDesktopPetSoundDevice device); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSoundEnumerator { int EnumAudioEndpoints(int flow, int mask, out IDesktopPetSoundDevices devices); int GetDefaultAudioEndpoint(int flow, int role, out IDesktopPetSoundDevice device); int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IDesktopPetSoundDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] public class DesktopPetSoundEnumeratorClass { }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSessionManager { int NotUsed1(); int NotUsed2(); int GetSessionEnumerator(out IDesktopPetSessions sessions); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSessions { int GetCount(out int count); int GetSession(int index, out IDesktopPetSession session); }
[Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSession { int GetState(out int state); int N1(); int N2(); int N3(); int N4(); int N5(); int N6(); int N7(); int N8(); int N9(); int N10(); int GetProcessId(out int pid); [PreserveSig] int IsSystemSounds(); }
[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetSimpleVolume { int SetMasterVolume(float level, ref Guid context); int GetMasterVolume(out float level); int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute); }
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetMicrophone { int N1(); int N2(); int N3(); int N4(); int N5(); int N6(); int N7(); int N8(); int N9(); int N10(); int N11(); int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute); }
[Guid("2A07407E-6497-4A18-9787-32F79BD0D98F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetTopology { int GetConnectorCount(out int count); int GetConnector(int index, out IDesktopPetConnector connector); }
[Guid("9C2C4058-23F5-41DE-877A-DF3AF236A09E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetConnector { int N1(); int N2(); int N3(); int N4(); int N5(); int N6(); int N7(); int GetDeviceIdConnectedTo([MarshalAs(UnmanagedType.LPWStr)] out string id); }
[StructLayout(LayoutKind.Sequential)] public struct DesktopPetKsProperty { public Guid Set; public uint Id; public uint Flags; }
[Guid("28F54685-06FD-11D2-B27A-00A0C9223196"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetKsControl { [PreserveSig] int KsProperty(ref DesktopPetKsProperty property, int length, IntPtr data, int dataLength, out int returned); }
public sealed class DesktopPetAppSound { public int Pid; public int Level; public bool Muted; public bool Playing; public bool System; }
public sealed class DesktopPetWireless { public string Name; public bool Connected; }
public static class DesktopPetAppAudio {
  static IDesktopPetSoundEnumerator Sounds() { return (IDesktopPetSoundEnumerator)new DesktopPetSoundEnumeratorClass(); }
  static object Open(IDesktopPetSoundDevice device, Type type) { Guid iid = type.GUID; object result; Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out result)); return result; }
  static IEnumerable<KeyValuePair<IDesktopPetSession, IDesktopPetSimpleVolume>> Sessions() {
    IDesktopPetSoundDevices devices; Marshal.ThrowExceptionForHR(Sounds().EnumAudioEndpoints(0, 1, out devices)); int outputs; devices.GetCount(out outputs);
    for (int d = 0; d < outputs; d++) { IDesktopPetSoundDevice device; devices.Item(d, out device); IDesktopPetSessions sessions; Marshal.ThrowExceptionForHR(((IDesktopPetSessionManager)Open(device, typeof(IDesktopPetSessionManager))).GetSessionEnumerator(out sessions));
      int count; sessions.GetCount(out count); for (int i = 0; i < count; i++) { IDesktopPetSession session; if (sessions.GetSession(i, out session) != 0) continue; yield return new KeyValuePair<IDesktopPetSession, IDesktopPetSimpleVolume>(session, (IDesktopPetSimpleVolume)session); } }
  }
  public static DesktopPetAppSound[] List() {
    var found = new List<DesktopPetAppSound>();
    foreach (var one in Sessions()) { int state, pid; float level; bool muted; one.Key.GetState(out state); if (state == 2) continue; one.Key.GetProcessId(out pid); one.Value.GetMasterVolume(out level); one.Value.GetMute(out muted); found.Add(new DesktopPetAppSound { Pid = pid, Level = (int)Math.Round(level * 100), Muted = muted, Playing = state == 1, System = one.Key.IsSystemSounds() == 0 }); }
    return found.ToArray();
  }
  public static void Set(int[] pids, int level, int mute) { Guid context = Guid.Empty; foreach (var one in Sessions()) { int pid; one.Key.GetProcessId(out pid); if (Array.IndexOf(pids, pid) < 0) continue; if (level >= 0) one.Value.SetMasterVolume(level / 100f, ref context); if (mute >= 0) one.Value.SetMute(mute == 1, ref context); } }
  static IDesktopPetMicrophone Microphone() { IDesktopPetSoundDevice device; Marshal.ThrowExceptionForHR(Sounds().GetDefaultAudioEndpoint(1, 1, out device)); return (IDesktopPetMicrophone)Open(device, typeof(IDesktopPetMicrophone)); }
  public static bool MicrophoneMuted() { bool muted; Marshal.ThrowExceptionForHR(Microphone().GetMute(out muted)); return muted; }
  public static void MuteMicrophone(bool mute) { Guid context = Guid.Empty; Marshal.ThrowExceptionForHR(Microphone().SetMute(mute, ref context)); }
  static string NameOf(IDesktopPetSoundDevice device) { IDesktopPetSoundProperties store; if (device.OpenPropertyStore(0, out store) != 0) return ""; var key = new DesktopPetSoundKey { Format = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), Id = 14 }; DesktopPetSoundValue value; return store.GetValue(ref key, out value) == 0 && value.Kind == 31 ? Marshal.PtrToStringUni(value.Value) : ""; }
  // An output that hangs on Bluetooth: the device behind its connector is a "bth…" one.
  static IEnumerable<KeyValuePair<IDesktopPetSoundDevice, IDesktopPetSoundDevice>> Wireless() {
    var sounds = Sounds(); IDesktopPetSoundDevices devices; Marshal.ThrowExceptionForHR(sounds.EnumAudioEndpoints(2, 1 | 8, out devices)); int count; devices.GetCount(out count);
    for (int i = 0; i < count; i++) { IDesktopPetSoundDevice device; devices.Item(i, out device); string id = null; IDesktopPetSoundDevice behind = null;
      try { IDesktopPetConnector connector; ((IDesktopPetTopology)Open(device, typeof(IDesktopPetTopology))).GetConnector(0, out connector); connector.GetDeviceIdConnectedTo(out id); } catch { }
      if (id == null || id.IndexOf("bth", StringComparison.OrdinalIgnoreCase) < 0 || sounds.GetDevice(id, out behind) != 0) continue;
      yield return new KeyValuePair<IDesktopPetSoundDevice, IDesktopPetSoundDevice>(device, behind); }
  }
  public static DesktopPetWireless[] WirelessList() { var found = new List<DesktopPetWireless>(); foreach (var one in Wireless()) { int state; one.Key.GetState(out state); found.Add(new DesktopPetWireless { Name = NameOf(one.Key), Connected = state == 1 }); } return found.ToArray(); }
  public static int Connect(string name, bool on) { int asked = 0; foreach (var one in Wireless()) { if (NameOf(one.Key).IndexOf(name, StringComparison.OrdinalIgnoreCase) < 0) continue; try { var control = (IDesktopPetKsControl)Open(one.Value, typeof(IDesktopPetKsControl)); var property = new DesktopPetKsProperty { Set = new Guid("7FA06C40-B8F6-4C7E-8556-E8C33A12E54D"), Id = on ? 0u : 1u, Flags = 1 }; int returned; if (control.KsProperty(ref property, Marshal.SizeOf(typeof(DesktopPetKsProperty)), IntPtr.Zero, 0, out returned) == 0) asked++; } catch { } } return asked; }
}
"@
`;
const APPS = "@{ apps = @([DesktopPetAppAudio]::List() | ForEach-Object { $process = Get-Process -Id $_.Pid -ErrorAction SilentlyContinue; @{ pid = $_.Pid; level = $_.Level; muted = $_.Muted; playing = $_.Playing; system = $_.System; name = [string]$process.ProcessName; label = $(try { [string]$process.Description } catch { '' }) } }) } | ConvertTo-Json -Depth 4 -Compress";
const WIRELESS = '@{ devices = @([DesktopPetAppAudio]::WirelessList() | ForEach-Object { @{ name = $_.Name; connected = $_.Connected } }) } | ConvertTo-Json -Depth 4 -Compress';

const plain = (text) => String(text ?? '').replace(/\.exe$/iu, '').replace(/[\s\-_.]+/gu, '').toLowerCase();
const clamp = (value) => Math.min(100, Math.max(0, Math.round(value)));
const BROWSER = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|360se|360chrome|qqbrowser)$/iu;

/** One entry per program with sound; the pids are all of its parts that play. */
function groupApps(apps) {
  const groups = new Map();
  for (const app of apps) {
    const key = app.system ? 'system' : app.name || String(app.pid);
    const group = groups.get(key) ?? { label: app.system ? '系统提示音' : app.label || app.name, level: app.level, muted: app.muted, name: app.system ? '系统提示音' : app.name, pids: [], playing: false };
    group.pids.push(app.pid);
    group.playing ||= app.playing;
    group.level = Math.max(group.level, app.level);
    group.muted &&= app.muted;
    groups.set(key, group);
  }
  return [...groups.values()];
}

function matchApps(groups, words) {
  const wanted = plain(words);
  if (!wanted) return [];
  if (/^(?:网页)?浏览器$/u.test(wanted)) return groups.filter((group) => BROWSER.test(group.name));
  const names = (group) => [plain(group.name), plain(group.label)].filter(Boolean);
  const exact = groups.filter((group) => names(group).includes(wanted));
  return exact.length ? exact : groups.filter((group) => names(group).some((name) => name.includes(wanted) || (name.length >= 2 && wanted.includes(name))));
}

/** Paired headphones show up once for music and once for calls: "耳机 (WH-1000XM4)" and "头戴式耳机 (WH-1000XM4 Hands-Free)". */
function groupWireless(devices) {
  const groups = new Map();
  for (const device of devices) {
    const name = (/\(([^()]+(?:\([^()]*\))?[^()]*)\)\s*$/u.exec(device.name)?.[1] ?? device.name).replace(/\s*(?:Hands-?Free.*|Stereo.*|免提.*|A2DP.*)$/iu, '').trim();
    const group = groups.get(name) ?? { connected: false, name };
    group.connected ||= device.connected;
    groups.set(name, group);
  }
  return [...groups.values()];
}

function createAppAudioService({ dryRun = isDryRun(), log, platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  const shortApps = (groups) => groups.map(({ label, level, muted, playing }) => ({ label, level, muted, playing }));

  async function app({ app: words, change, percent }) {
    const groups = groupApps((await runJson(`${INTEROP}\n${APPS}`)).apps);
    if (!words) return { apps: shortApps(groups), ok: true };
    const matches = matchApps(groups, words);
    if (matches.length !== 1) return { apps: shortApps(matches.length ? matches : groups), error: matches.length ? 'several' : 'no-app', ok: false };
    const [target] = matches;
    const amount = Number(percent);
    const step = Number.isFinite(amount) && amount > 0 ? amount : 20;
    if (change === 'set' && !Number.isFinite(amount)) return { error: '要设成多少没有说。', ok: false };
    const level = change === 'set' ? clamp(amount) : change === 'up' ? clamp(target.level + step) : change === 'down' ? clamp(target.level - step) : -1;
    const mute = change === 'mute' ? 1 : change === 'unmute' || change === 'set' || change === 'up' ? 0 : -1;
    if (level < 0 && mute < 0) return { apps: shortApps([target]), ok: true };
    if (dryRun) return { apps: shortApps([target]), dryRun, ok: true };
    const after = groupApps((await runJson(`${INTEROP}\n[DesktopPetAppAudio]::Set([int[]]@(${target.pids.map(Number).join(', ')}), ${level}, ${mute})\n${APPS}`)).apps).find((group) => group.name === target.name);
    const reached = after && (level < 0 || Math.abs(after.level - level) <= 2) && (mute < 0 || after.muted === (mute === 1));
    log?.('app volume', { change, reached: Boolean(reached) });
    return reached ? { apps: shortApps([after]), ok: true } : { error: '没有调成。', ok: false };
  }

  async function microphone({ on }) {
    const { muted } = await runJson(`${INTEROP}\n@{ muted = [DesktopPetAppAudio]::MicrophoneMuted() } | ConvertTo-Json -Compress`);
    if (on === undefined) return { muted, ok: true };
    if (muted === !on) return { already: true, muted, ok: true };
    if (dryRun) return { dryRun, muted: !on, ok: true };
    const after = await runJson(`${INTEROP}\n[DesktopPetAppAudio]::MuteMicrophone($${!on})\n@{ muted = [DesktopPetAppAudio]::MicrophoneMuted() } | ConvertTo-Json -Compress`);
    return after.muted === !on ? { muted: after.muted, ok: true } : { error: '麦克风没有接受。', ok: false };
  }

  async function wireless({ device, on }) {
    const read = async () => groupWireless((await runJson(`${INTEROP}\n${WIRELESS}`)).devices);
    const devices = await read();
    if (!device && on === undefined) return { devices, ok: true };
    if (!devices.length) return { devices, error: 'none-paired', ok: false };
    const wanted = plain(device);
    const named = devices.filter((entry) => plain(entry.name).includes(wanted) || wanted.includes(plain(entry.name)));
    // "连上我的耳机" with one pair known: that one.
    const matches = named.length ? named : /耳机|音箱|音响|蓝牙|headphone|speaker/iu.test(wanted) || !wanted ? devices : [];
    if (matches.length !== 1) return { devices: matches.length ? matches : devices, error: matches.length ? 'several' : 'no-device', ok: false };
    const [target] = matches;
    if (target.connected === on) return { already: true, ok: true, used: target.name };
    if (dryRun) return { dryRun, ok: true, used: target.name };
    const { asked } = await runJson(`${INTEROP}\n@{ asked = [DesktopPetAppAudio]::Connect('${target.name.replace(/'/gu, "''")}', $${on}) } | ConvertTo-Json -Compress`, 30_000);
    for (let attempt = 0; asked && attempt < 8; attempt += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      if ((await read()).find((entry) => entry.name === target.name)?.connected === on) return { ok: true, used: target.name };
    }
    return { error: 'no-answer', ok: false, used: target.name };
  }

  const actions = { app, microphone, wireless };
  return async function control({ action, ...request } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (!Object.hasOwn(actions, action)) return { error: `不支持的动作：${action}`, ok: false };
    try {
      return await actions[action](request);
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createAppAudioService, groupApps, groupWireless, matchApps };
