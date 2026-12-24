const { createJsonScriptRunner, failure } = require('./jsonScript.cjs');

// How the computer is doing right now (12-25): battery, free space, who uses memory and processor,
// the graphics card, the network. Only looks. It used to take a command or two each, or the task
// manager read off the screen.

const PARTS = {
  battery: String.raw`
$battery = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$result.battery = $(if ($battery) { @{ percent = [int]$battery.EstimatedChargeRemaining; status = [int]$battery.BatteryStatus; minutes = [int64]$battery.EstimatedRunTime } } else { $null })`,
  disk: String.raw`
$result.disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3 OR DriveType=2' | Where-Object { $_.Size } | ForEach-Object { @{ name = $_.DeviceID; free = [math]::Round($_.FreeSpace / 1GB, 1); size = [math]::Round($_.Size / 1GB, 1); label = [string]$_.VolumeName } })`,
  // Processor time over one second, added up per program (a browser is dozens of processes).
  performance: String.raw`
$cores = [Environment]::ProcessorCount
$before = @{}; foreach ($p in [Diagnostics.Process]::GetProcesses()) { try { $before[$p.Id] = $p.TotalProcessorTime.TotalMilliseconds } catch { } }
$watch = [Diagnostics.Stopwatch]::StartNew(); Start-Sleep -Milliseconds 1000; $took = $watch.Elapsed.TotalMilliseconds
$programs = @{}
foreach ($p in [Diagnostics.Process]::GetProcesses()) {
  if ($p.Id -eq 0) { continue }
  $entry = $programs[$p.ProcessName]; if (-not $entry) { $entry = @{ name = $p.ProcessName; mb = 0.0; cpu = 0.0; count = 0; label = '' }; $programs[$p.ProcessName] = $entry }
  $entry.count++; $entry.mb += $p.WorkingSet64 / 1MB
  try { if ($before.ContainsKey($p.Id)) { $entry.cpu += ($p.TotalProcessorTime.TotalMilliseconds - $before[$p.Id]) / $took / $cores * 100 } } catch { }
}
$top = @(@($programs.Values | Sort-Object { -$_.mb } | Select-Object -First 6) + @($programs.Values | Sort-Object { -$_.cpu } | Select-Object -First 6))
foreach ($entry in $top) { if (-not $entry.label) { try { $entry.label = [string](Get-Process -Name $entry.name | Where-Object { $_.Description } | Select-Object -First 1).Description } catch { } } ; $entry.mb = [int]$entry.mb; $entry.cpu = [math]::Round($entry.cpu, 1) }
$os = Get-CimInstance Win32_OperatingSystem
$total = [math]::Round(($programs.Values | ForEach-Object { $_.cpu } | Measure-Object -Sum).Sum, 0)
$result.performance = @{ cpu = [math]::Min(100, $total); memoryTotal = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1); memoryFree = [math]::Round($os.FreePhysicalMemory / 1MB, 1); byMemory = @($top | Select-Object -First 6); byCpu = @($top | Select-Object -Skip 6 | Where-Object { $_.cpu -ge 0.5 }) }`,
  gpu: String.raw`
$result.gpus = @()
$tool = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
if ($tool) { $result.gpus = @(& $tool.Source '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu' '--format=csv,noheader,nounits' 2>$null | ForEach-Object { $cells = $_ -split '\s*,\s*'; if ($cells.Count -ge 5) { @{ name = $cells[0]; load = $cells[1]; used = $cells[2]; total = $cells[3]; temperature = $cells[4] } } }) }`,
  // The router first, then a public address: tells "my own line" from "the internet".
  network: String.raw`
$route = Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=TRUE' | Where-Object { $_.DefaultIPGateway } | Sort-Object IPConnectionMetric | Select-Object -First 1
function Measure-DesktopPetPing($address) { $ping = New-Object Net.NetworkInformation.Ping; $times = @(); $lost = 0; for ($i = 0; $i -lt 4; $i++) { try { $reply = $ping.Send($address, 1000); if ($reply.Status -eq 'Success') { $times += $reply.RoundtripTime } else { $lost++ } } catch { $lost++ } } ; @{ ms = $(if ($times.Count) { [int]($times | Measure-Object -Average).Average } else { -1 }); lost = $lost } }
$wifi = ''; try { $wifi = [string](netsh wlan show interfaces 2>$null | Select-String '^\s+SSID\s+:\s+(.+)$' | Select-Object -First 1).Matches.Groups[1].Value } catch { }
if ($route) {
  $adapter = Get-CimInstance Win32_NetworkAdapter -Filter "Index=$($route.Index)"
  $gateway = @($route.DefaultIPGateway | Where-Object { $_ -match '^\d+\.' }) | Select-Object -First 1
  $name = $false; $clock = [Diagnostics.Stopwatch]::StartNew(); try { [void][Net.Dns]::GetHostAddresses('www.baidu.com'); $name = $true } catch { }
  $result.network = @{ adapter = [string]$adapter.NetConnectionID; address = [string](@($route.IPAddress | Where-Object { $_ -match '^\d+\.' }) | Select-Object -First 1); gateway = [string]$gateway; speed = [math]::Round([double]$adapter.Speed / 1e6); wifi = $wifi; router = $(if ($gateway) { Measure-DesktopPetPing $gateway } else { $null }); internet = Measure-DesktopPetPing '223.5.5.5'; names = $name; namesMs = [int]$clock.ElapsedMilliseconds }
} else { $result.network = @{ adapter = ''; wifi = $wifi } }`,
  updates: String.raw`
$session = New-Object -ComObject Microsoft.Update.Session
$found = $session.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0")
$result.updates = @($found.Updates | Select-Object -First 15 | ForEach-Object { [string]$_.Title })
$result.updateCount = $found.Updates.Count`,
};

function createComputerStatusService({ platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  return async function control({ about } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    const wanted = (Array.isArray(about) ? about : [about]).filter((part) => Object.hasOwn(PARTS, part));
    if (!wanted.length) return { error: '要看什么没有说。', ok: false };
    try {
      // Windows Update takes its time; the rest answers in a second or two.
      const status = await runJson(`$result = @{}\n${wanted.map((part) => PARTS[part]).join('\n')}\n$result | ConvertTo-Json -Depth 6 -Compress`, wanted.includes('updates') ? 90_000 : 20_000);
      return { ok: true, status };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createComputerStatusService, STATUS_PARTS: Object.keys(PARTS) };
