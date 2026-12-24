const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// Which device the sound comes out of (12-24): "换成耳机""声音从音箱出". Windows has no public call to
// change it; IPolicyConfig is what its own sound panel uses, and what every switcher uses since Vista.

const INTEROP = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)] public struct DesktopPetPropertyKey { public Guid Format; public int Id; }
[StructLayout(LayoutKind.Sequential)] public struct DesktopPetPropVariant { public ushort Kind; public ushort A; public ushort B; public ushort C; public IntPtr Value; public IntPtr Rest; }
[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetPropertyStore { int GetCount(out int count); int GetAt(int index, out DesktopPetPropertyKey key); int GetValue(ref DesktopPetPropertyKey key, out DesktopPetPropVariant value); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetOutput {
  int Activate(ref Guid iid, int context, IntPtr parameters, out IntPtr result);
  int OpenPropertyStore(int access, out IDesktopPetPropertyStore store);
  int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetOutputList { int GetCount(out int count); int Item(int index, out IDesktopPetOutput device); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetOutputs { int EnumAudioEndpoints(int flow, int mask, out IDesktopPetOutputList devices); int GetDefaultAudioEndpoint(int flow, int role, out IDesktopPetOutput device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] public class DesktopPetOutputsClass { }
[Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetPolicyConfig {
  int Unused1(); int Unused2(); int Unused3(); int Unused4(); int Unused5(); int Unused6(); int Unused7(); int Unused8(); int Unused9(); int Unused10();
  int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
}
[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] public class DesktopPetPolicyConfigClass { }
public sealed class DesktopPetOutputInfo { public string Id; public string Name; public bool Current; }
public static class DesktopPetAudioOutputs {
  static string IdOf(IDesktopPetOutput device) { string id; Marshal.ThrowExceptionForHR(device.GetId(out id)); return id; }
  static string NameOf(IDesktopPetOutput device) {
    IDesktopPetPropertyStore store; Marshal.ThrowExceptionForHR(device.OpenPropertyStore(0, out store));
    var key = new DesktopPetPropertyKey { Format = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), Id = 14 };
    DesktopPetPropVariant value; Marshal.ThrowExceptionForHR(store.GetValue(ref key, out value));
    return value.Kind == 31 ? Marshal.PtrToStringUni(value.Value) : "";
  }
  public static DesktopPetOutputInfo[] List() {
    var outputs = (IDesktopPetOutputs)new DesktopPetOutputsClass();
    IDesktopPetOutputList list; Marshal.ThrowExceptionForHR(outputs.EnumAudioEndpoints(0, 1, out list));
    IDesktopPetOutput current; string currentId = outputs.GetDefaultAudioEndpoint(0, 1, out current) == 0 ? IdOf(current) : "";
    int count; Marshal.ThrowExceptionForHR(list.GetCount(out count));
    var found = new List<DesktopPetOutputInfo>();
    for (int i = 0; i < count; i++) { IDesktopPetOutput device; Marshal.ThrowExceptionForHR(list.Item(i, out device)); string id = IdOf(device); found.Add(new DesktopPetOutputInfo { Id = id, Name = NameOf(device), Current = id == currentId }); }
    return found.ToArray();
  }
  public static void Use(string id) { var config = (IDesktopPetPolicyConfig)new DesktopPetPolicyConfigClass(); for (int role = 0; role < 3; role++) Marshal.ThrowExceptionForHR(config.SetDefaultEndpoint(id, role)); }
}
"@
`;
const LIST = '@{ outputs = @([DesktopPetAudioOutputs]::List() | ForEach-Object { @{ id = $_.Id; name = $_.Name; current = $_.Current } }) } | ConvertTo-Json -Depth 4 -Compress';

const KINDS = [
  { asked: /耳机|耳麦|耳塞|头戴|headphone|headset|buds|airpods/iu, named: /耳机|耳麦|头戴|headphone|headset|earphone|buds|airpods|hands-?free/iu },
  { asked: /音箱|音响|扬声器|喇叭|外放|speaker/iu, named: /扬声器|音箱|音响|speaker/iu },
  { asked: /电视|显示器|屏幕|hdmi|tv/iu, named: /hdmi|display|nvidia|amd|intel|电视|显示|tv/iu },
];
const plain = (text) => String(text ?? '').replace(/\s+/gu, '').toLowerCase();

/** The outputs the words may mean: by name first, then by kind ("耳机" also finds "AirPods"). */
function matchOutputs(outputs, wanted) {
  const query = plain(wanted);
  if (!query) return [];
  const named = outputs.filter((output) => plain(output.name).includes(query) || query.includes(plain(output.name)));
  if (named.length) return named;
  const kind = KINDS.find((entry) => entry.asked.test(query));
  return kind ? outputs.filter((output) => kind.named.test(output.name)) : [];
}

const publicOutputs = (outputs) => outputs.map(({ current, name }) => ({ current, name }));

function createAudioOutputService({ dryRun = isDryRun(), log, platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  return async function control({ action, device } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    try {
      const { outputs } = await runJson(`${INTEROP}\n${LIST}`);
      if (action === 'outputs') return { ok: true, outputs: publicOutputs(outputs) };
      if (action !== 'use_output') return { error: `不支持的动作：${action}`, ok: false };
      const matches = matchOutputs(outputs, device);
      if (matches.length !== 1) return { error: matches.length ? 'several' : 'no-such-output', ok: false, outputs: publicOutputs(matches.length ? matches : outputs) };
      const [target] = matches;
      if (target.current) return { already: true, ok: true, outputs: publicOutputs(outputs), used: target.name };
      if (dryRun) return { dryRun, ok: true, outputs: publicOutputs(outputs), used: target.name };
      const after = (await runJson(`${INTEROP}\n[DesktopPetAudioOutputs]::Use('${target.id.replace(/'/gu, "''")}')\nStart-Sleep -Milliseconds 200\n${LIST}`)).outputs;
      const reached = after.some((output) => output.id === target.id && output.current);
      log?.('audio output', { outputs: after.length, reached });
      return { ...(reached ? {} : { error: '电脑没有接受这次切换。' }), ok: reached, outputs: publicOutputs(after), used: target.name };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createAudioOutputService, matchOutputs };
