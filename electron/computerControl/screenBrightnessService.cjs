const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// Screen brightness (12-24). A laptop's own screen answers through Windows (WMI), a monitor on a
// cable through DDC/CI, the channel its own buttons use; many TVs and docks do not pass that on,
// and then she says so instead of pretending.

const INTEROP = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public sealed class DesktopPetMonitorLevel { public int Index; public uint Min; public uint Max; public uint Now; }
public static class DesktopPetMonitorBrightness {
  delegate bool MonitorProc(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PhysicalMonitor { public IntPtr Handle; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Name; }
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc proc, IntPtr data);
  [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr monitor, out uint count);
  [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr monitor, uint count, [Out] PhysicalMonitor[] monitors);
  [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr monitor, out uint min, out uint now, out uint max);
  [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr monitor, uint level);
  [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint count, PhysicalMonitor[] monitors);
  static void Each(Action<int, IntPtr> visit) {
    int index = 0;
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (monitor, dc, rect, data) => {
      uint count;
      if (!GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, out count) || count == 0) return true;
      var monitors = new PhysicalMonitor[count];
      if (!GetPhysicalMonitorsFromHMONITOR(monitor, count, monitors)) return true;
      try { foreach (var one in monitors) visit(index++, one.Handle); } finally { DestroyPhysicalMonitors(count, monitors); }
      return true;
    }, IntPtr.Zero);
  }
  public static DesktopPetMonitorLevel[] Read() {
    var found = new List<DesktopPetMonitorLevel>();
    Each((index, handle) => {
      uint min, now, max;
      // The cable channel drops a question now and then.
      for (int attempt = 0; attempt < 2; attempt++) {
        if (GetMonitorBrightness(handle, out min, out now, out max) && max > min) { found.Add(new DesktopPetMonitorLevel { Index = index, Min = min, Now = now, Max = max }); break; }
        System.Threading.Thread.Sleep(60);
      }
    });
    return found.ToArray();
  }
  public static void Set(int wanted, uint level) { Each((index, handle) => { if (index == wanted) SetMonitorBrightness(handle, level); }); }
}
"@
`;

const READ = String.raw`
$builtin = @()
try { $builtin = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Where-Object { $_.Active } | ForEach-Object { [int]$_.CurrentBrightness }) } catch { }
@{ builtin = @($builtin); external = @([DesktopPetMonitorBrightness]::Read() | ForEach-Object { @{ index = $_.Index; min = $_.Min; now = $_.Now; max = $_.Max } }) } | ConvertTo-Json -Depth 4 -Compress`;

const clamp = (value) => Math.min(100, Math.max(0, Math.round(value)));

/** The screens that can be set, each with a level from 0 to 100. */
function listScreens({ builtin = [], external = [] }) {
  return [
    ...builtin.slice(0, 1).map((level) => ({ kind: 'builtin', level, name: '笔记本屏幕' })),
    ...external.map((screen, position) => ({ ...screen, kind: 'external', level: clamp(((screen.now - screen.min) / (screen.max - screen.min)) * 100), name: external.length > 1 ? `外接屏幕 ${position + 1}` : '外接屏幕' })),
  ];
}

/** The new level of every screen this request is about. */
function planBrightness(request, screens) {
  const chosen = screens.filter((screen) => !['builtin', 'external'].includes(request.screen) || screen.kind === request.screen);
  const amount = Number(request.percent);
  const step = Number.isFinite(amount) && amount > 0 ? amount : 20;
  return chosen.map((screen) => ({
    ...screen,
    target: clamp(request.action === 'set' ? amount : request.action === 'up' ? screen.level + step : screen.level - step),
  }));
}

function setScript(plan) {
  const lines = plan.map((screen) => (screen.kind === 'builtin'
    ? `Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]${screen.target} } | Out-Null`
    : `[DesktopPetMonitorBrightness]::Set(${Number(screen.index)}, ${Math.round(screen.min + (screen.target / 100) * (screen.max - screen.min))})`));
  return `${lines.join('\n')}\nStart-Sleep -Milliseconds 250`;
}

function createScreenBrightnessService({ dryRun = isDryRun(), log, platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  return async function control(request = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (!['down', 'set', 'status', 'up'].includes(request.action)) return { error: `不支持的动作：${request.action}`, ok: false };
    if (request.action === 'set' && (request.percent === null || !Number.isFinite(Number(request.percent)))) return { error: '要调到多亮没有说。', ok: false };
    try {
      const screens = listScreens(await runJson(`${INTEROP}\n${READ}`));
      if (!screens.length) return { error: 'no-screen', ok: false, screens: [] };
      if (request.action === 'status') return { ok: true, screens };
      const plan = planBrightness(request, screens);
      if (!plan.length) return { error: 'no-such-screen', ok: false, screens };
      if (dryRun) return { dryRun, ok: true, screens: plan };
      const after = listScreens(await runJson(`${INTEROP}\n${setScript(plan)}\n${READ}`, 12_000));
      // Read back: some panels only have steps, so close counts.
      const missed = plan.filter((screen) => {
        const now = after.find((entry) => entry.name === screen.name);
        return !now || Math.abs(now.level - screen.target) > 7;
      }).map((screen) => screen.name);
      log?.('brightness', { action: request.action, missed: missed.length, screens: plan.length });
      return { missed, ok: missed.length < plan.length, screens: after.filter((screen) => plan.some((entry) => entry.name === screen.name)) };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createScreenBrightnessService, listScreens, planBrightness };
