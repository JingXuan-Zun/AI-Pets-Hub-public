const { createTopLevelWindowEnumeratorPowerShell } = require('./topLevelWindowEnumeratorPowerShell.cjs');

// A browser tab titled "WeGame 官网" is not the WeGame app: when an installed app was found to
// launch, browser windows that match only by title are skipped (README known issue, fixed
// 2026-11-18). With no installed app, a matching page may be just what the user meant.
const BROWSER_PROCESS_NAMES = ['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'iexplore', '360se', '360chrome', 'qqbrowser', 'sogouexplorer', '2345explorer', 'liebao', 'maxthon', 'ucbrowser', 'quark'];

const HER_PROFILE_MARKER = 'browser-search-profile';

function createFocusExistingAppWindowScript({ focusCandidates, hasPid, requestedPid, hasHwnd, requestedHwnd, skipBrowserTitleOnly = false }) {
  return [
    String.raw`
$ErrorActionPreference = 'Stop'
$processNames = @'
`,
    String.raw`${JSON.stringify(focusCandidates.processNames)}`,
    String.raw`
'@ | ConvertFrom-Json
$titleQueries = @'
`,
    String.raw`${JSON.stringify(focusCandidates.titleQueries)}`,
    String.raw`
'@ | ConvertFrom-Json
$requestedPid = `,
    String.raw`${hasPid ? Math.round(requestedPid) : 0}`,
    String.raw`
$requestedHwnd = `,
    String.raw`${hasHwnd ? Math.round(requestedHwnd) : 0}`,
    String.raw`
$skipBrowserTitleOnly = `,
    String.raw`${skipBrowserTitleOnly ? '$true' : '$false'}`,
    String.raw`
$browserProcessNames = @('${BROWSER_PROCESS_NAMES.join("','")}')

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class DesktopPetWindowFocus {
  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
}
"@

function Normalize-DesktopPetText($value) {
  if ($null -eq $value) {
    return ''
  }

  return ([string]$value).Trim().ToLowerInvariant() -replace '[\s\(\)\[\]\{\}"''._\-:：,，。、【】（）「」『』]+', ''
}

`,
    String.raw`${createTopLevelWindowEnumeratorPowerShell()}`,
    String.raw`

$normalizedProcessNames = @($processNames | ForEach-Object { ([string]$_).Trim().ToLowerInvariant() } | Where-Object { $_ })
$normalizedTitleQueries = @($titleQueries | ForEach-Object { Normalize-DesktopPetText $_ } | Where-Object { $_ })
$windows = Get-DesktopPetTopLevelWindows
# Her own browser is the same program with its own profile: opening “Chrome” brought HER window
# forward and called it done (12-24). Its processes are left out unless asked for by handle or pid.
$herBrowserPids = @()
$wantedBrowsers = @($normalizedProcessNames | Where-Object { $browserProcessNames -contains $_ })
if ($wantedBrowsers.Count -gt 0) {
  $filter = ($wantedBrowsers | ForEach-Object { "Name='$_.exe'" }) -join ' OR '
  $herBrowserPids = @(Get-CimInstance Win32_Process -Filter $filter -ErrorAction SilentlyContinue | Where-Object { ([string]$_.CommandLine).Contains('${HER_PROFILE_MARKER}') } | ForEach-Object { [int64]$_.ProcessId })
}
$matches = @()

foreach ($window in $windows) {
  $processName = ([string]$window.processName).Trim().ToLowerInvariant()
  $title = Normalize-DesktopPetText $window.title
  $processMatch = $normalizedProcessNames -contains $processName
  $titleMatch = $false

  foreach ($titleQuery in $normalizedTitleQueries) {
    if ($title -and $title.Contains($titleQuery)) {
      $titleMatch = $true
      break
    }
  }

  $handleMatch = ($requestedHwnd -gt 0 -and [int64]$window.hwnd -eq $requestedHwnd)
  $pidMatch = ($requestedPid -gt 0 -and [int64]$window.pid -eq $requestedPid)
  if (-not ($handleMatch -or $pidMatch) -and ($herBrowserPids -contains [int64]$window.pid)) {
    continue
  }
  if ($skipBrowserTitleOnly -and $titleMatch -and -not ($handleMatch -or $pidMatch -or $processMatch) -and ($browserProcessNames -contains $processName)) {
    continue
  }
  if ($handleMatch -or $pidMatch -or $processMatch -or $titleMatch) {
    $matches += [PSCustomObject]@{
      Process = $window
      Score = $(if ($handleMatch) { 10000 } elseif ($pidMatch) { 1000 } elseif ($processMatch) { 100 } else { 60 }) + [Math]::Max(0, 40 - [int]$window.topLevelOrder)
    }
  }
}

$match = $matches | Sort-Object -Property Score -Descending | Select-Object -First 1
if ($null -eq $match) {
  @{ ok = $false; reason = 'no-window-match' } | ConvertTo-Json -Depth 4 -Compress
  exit 0
}

$targetProcess = $match.Process
$handle = [IntPtr]$targetProcess.handle
if ([DesktopPetTopLevelWindowEnumerator]::IsIconic($handle)) {
  [void][DesktopPetTopLevelWindowEnumerator]::ShowWindowAsync($handle, 9)
} else {
  [void][DesktopPetTopLevelWindowEnumerator]::ShowWindowAsync($handle, 5)
}

 $targetAlive = [DesktopPetTopLevelWindowEnumerator]::IsWindow($handle)
 $focused = $false
 $foregroundHwnd = 0
 $foregroundMatchesTarget = $false
 $focusStatus = 'unverified'
for ($attempt = 0; $attempt -lt 5; $attempt++) {
  $targetAlive = [DesktopPetTopLevelWindowEnumerator]::IsWindow($handle)
  if (!$targetAlive) {
    $focusStatus = 'failed'
    break
  }

  $foregroundBeforeHandle = [DesktopPetTopLevelWindowEnumerator]::GetForegroundWindow()
  $foregroundProcessId = [uint32]0
  $foregroundThreadId = $(if ($foregroundBeforeHandle -eq [IntPtr]::Zero) { 0 } else { [DesktopPetTopLevelWindowEnumerator]::GetWindowThreadProcessId($foregroundBeforeHandle, [ref]$foregroundProcessId) })
  $currentThreadId = [DesktopPetTopLevelWindowEnumerator]::GetCurrentThreadId()
  $attached = $false
  if ($foregroundThreadId -gt 0 -and $foregroundThreadId -ne $currentThreadId) {
    $attached = [DesktopPetTopLevelWindowEnumerator]::AttachThreadInput($currentThreadId, $foregroundThreadId, $true)
  }
  try {
    # Windows refuses to bring a window forward for a process that did not get the last input
    # (it showed as 4-5 failed attempts, ~2.5 s, then keys went nowhere). A synthetic Alt tap
    # counts as that input; done only after the plain request failed once.
    if ($attempt -gt 0) {
      [DesktopPetTopLevelWindowEnumerator]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
      [DesktopPetTopLevelWindowEnumerator]::keybd_event(0x12, 0, 0x0002, [UIntPtr]::Zero)
    }
    $focused = [DesktopPetTopLevelWindowEnumerator]::SetForegroundWindow($handle)
  } finally {
    if ($attached) {
      [void][DesktopPetTopLevelWindowEnumerator]::AttachThreadInput($currentThreadId, $foregroundThreadId, $false)
    }
  }
  $settleDelay = @(120, 240, 400, 600, 900)[$attempt]
  Start-Sleep -Milliseconds $settleDelay
  $foregroundHandle = [DesktopPetTopLevelWindowEnumerator]::GetForegroundWindow()
  $foregroundHwnd = $(if ($foregroundHandle -eq [IntPtr]::Zero) { 0 } else { [int64]$foregroundHandle.ToInt64() })
  $foregroundMatchesTarget = ([int64]$foregroundHwnd -eq [int64]$targetProcess.hwnd)
  if ($foregroundMatchesTarget) {
    $focusStatus = 'confirmed'
    break
  }
  if ($foregroundHwnd -eq 0) {
    $focusStatus = 'unverified'
    continue
  }
  $focusStatus = 'failed'
}
@{
  ok = [bool]$foregroundMatchesTarget
  hwnd = $targetProcess.hwnd
  processName = $targetProcess.processName
  title = $targetProcess.title
  pid = $targetProcess.pid
  foregroundHwnd = $foregroundHwnd
  foregroundMatchesTarget = $foregroundMatchesTarget
  focusRequestAccepted = [bool]$focused
  focusAttempts = $attempt + 1
  focusStatus = $focusStatus
  targetAlive = $targetAlive
  reason = $(if ($foregroundMatchesTarget) { '' } elseif ($focusStatus -eq 'unverified') { "foreground query remained transient after $($attempt + 1) attempt(s); last foreground hwnd $foregroundHwnd" } else { "foreground hwnd $foregroundHwnd did not match target hwnd $($targetProcess.hwnd)" })
} | ConvertTo-Json -Depth 4 -Compress
`,
  ].join('');
}

module.exports = { createFocusExistingAppWindowScript };
