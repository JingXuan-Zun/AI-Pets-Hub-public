// The programs that run now and their windows, for ending one that is stuck (programEndService.cjs).

const INSPECT = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public sealed class DesktopPetProgramWindow { public int Pid; public string Title; public bool Hung; }
public static class DesktopPetProgramWindows {
  delegate bool WindowProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr window);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  public static DesktopPetProgramWindow[] List() {
    var found = new List<DesktopPetProgramWindow>();
    EnumWindows((window, data) => {
      if (!IsWindowVisible(window)) return true;
      var title = new StringBuilder(300); GetWindowText(window, title, 300);
      if (title.Length == 0) return true;
      // Store apps that sleep look stuck, and Windows draws its own stand-in ("Ghost") over a stuck window.
      var kind = new StringBuilder(120); GetClassName(window, kind, 120);
      string name = kind.ToString();
      if (name == "Ghost" || name == "Windows.UI.Core.CoreWindow" || name == "ApplicationFrameWindow") return true;
      int pid; GetWindowThreadProcessId(window, out pid);
      found.Add(new DesktopPetProgramWindow { Pid = pid, Title = title.ToString(), Hung = IsHungAppWindow(window) });
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
}
"@
$descriptions = @{}
$processes = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate,WorkingSetSize,CommandLine | ForEach-Object {
  $path = [string]$_.ExecutablePath
  if ($path -and -not $descriptions.ContainsKey($path)) { try { $descriptions[$path] = [string][Diagnostics.FileVersionInfo]::GetVersionInfo($path).FileDescription } catch { $descriptions[$path] = '' } }
  @{ pid = [int]$_.ProcessId; parent = [int]$_.ParentProcessId; name = [string]$_.Name; path = $path; description = $(if ($path) { $descriptions[$path] } else { '' }); startedAt = $(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }); mb = [int]([double]$_.WorkingSetSize / 1MB); hers = ([string]$_.CommandLine).Contains('browser-search-profile') }
})
@{ processes = $processes; windows = @([DesktopPetProgramWindows]::List() | ForEach-Object { @{ pid = $_.Pid; title = $_.Title; hung = $_.Hung } }) } | ConvertTo-Json -Depth 4 -Compress`;

/** Ends exactly these processes: a pid that was given to another program meanwhile is left alone. */
function endScript(processes) {
  const targets = processes.map((process) => `@{ id = ${Number(process.pid)}; startedAt = ${Number(process.startedAt)} }`).join(', ');
  return `
$denied = @(); $left = @(); $running = @()
foreach ($target in @(${targets})) {
  try { $process = [Diagnostics.Process]::GetProcessById($target.id) } catch { continue }
  try {
    if ([Math]::Abs(([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds() - $target.startedAt) -gt 50) { continue }
    $process.Kill(); $running += $process
  } catch { if ($process.HasExited) { continue }; $denied += $target.id }
}
$until = [DateTime]::UtcNow.AddSeconds(4)
foreach ($process in $running) { $wait = [int][Math]::Max(0, ($until - [DateTime]::UtcNow).TotalMilliseconds); if (-not $process.WaitForExit($wait)) { $left += $process.Id } }
@{ denied = @($denied); left = @($left); ended = $running.Count - $left.Count } | ConvertTo-Json -Compress`;
}

module.exports = { INSPECT, endScript };
