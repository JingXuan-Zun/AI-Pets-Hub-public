const { createJsonScriptRunner } = require('./jsonScript.cjs');

// The Recycle Bin (12-25): what is in it, getting something back, emptying it.

const ITEMS = String.raw`
$bin = (New-Object -ComObject Shell.Application).Namespace(10)
function Read-DesktopPetDeleted { @($bin.Items() | ForEach-Object {
  $name = [string]$_.Name; $extension = [IO.Path]::GetExtension([string]$_.Path)
  if ($extension -and -not $name.EndsWith($extension, 'OrdinalIgnoreCase')) { $name += $extension }
  $deleted = $_.ExtendedProperty('System.Recycle.DateDeleted')
  @{ id = [string]$_.Path; name = $name; from = [string]$_.ExtendedProperty('System.Recycle.DeletedFrom'); size = [int64]$_.ExtendedProperty('System.Size'); at = $(if ($deleted) { ([DateTimeOffset]([DateTime]::SpecifyKind($deleted, 'Utc'))).ToUnixTimeMilliseconds() } else { 0 }) }
}) }
`;

const matches = (items, query) => {
  const wanted = query.replace(/\s+/gu, '').toLowerCase();
  const name = (item) => item.name.replace(/\s+/gu, '').toLowerCase();
  const exact = items.filter((item) => name(item) === wanted || `${item.from}\\${item.name}`.toLowerCase() === query.toLowerCase());
  return exact.length ? exact : items.filter((item) => name(item).includes(wanted));
};

function createRecycleBinService({ dryRun, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  async function list() {
    // @(…) here too: PowerShell hands back nothing for an empty bin and the bare thing for one item (12-26).
    const { items } = await runJson(`${ITEMS}\n@{ items = @(Read-DesktopPetDeleted) } | ConvertTo-Json -Depth 4 -Compress`, 20_000);
    return [...items].sort((a, b) => b.at - a.at);
  }

  async function restore(query) {
    const items = await list();
    // Nothing said: the one thrown away last ("把刚删的找回来").
    const found = query ? matches(items, query) : items.slice(0, 1);
    if (!found.length) return { error: 'not-found', ok: false };
    // Deleted several times under one name: the last one.
    if (new Set(found.map((item) => `${item.from}\\${item.name}`)).size > 1) return { error: 'several', items: found.slice(0, 10), ok: false };
    const [item] = found;
    const target = `${item.from}\\${item.name}`;
    if (dryRun) return { dryRun, ok: true, path: target };
    const result = await runJson(`$target = '${target.replace(/'/gu, "''")}'
if (Test-Path -LiteralPath $target) { @{ taken = $true } | ConvertTo-Json -Compress; exit 0 }
if (-not (Test-Path -LiteralPath '${item.from.replace(/'/gu, "''")}')) { [void](New-Item -ItemType Directory -Force -Path '${item.from.replace(/'/gu, "''")}') }
$bin = (New-Object -ComObject Shell.Application).Namespace(10)
$item = $bin.Items() | Where-Object { $_.Path -eq '${item.id.replace(/'/gu, "''")}' } | Select-Object -First 1
$item.InvokeVerb('undelete')
$back = $false; for ($i = 0; $i -lt 25 -and -not $back; $i++) { Start-Sleep -Milliseconds 200; $back = Test-Path -LiteralPath $target }
@{ back = $back } | ConvertTo-Json -Compress`, 15_000);
    if (result.taken) return { error: 'taken', ok: false, path: target };
    return result.back ? { ok: true, path: target } : { error: '没有还原成。', ok: false, path: target };
  }

  async function empty() {
    if (dryRun) return { dryRun, ok: true };
    const { left } = await runJson(`Add-Type -Namespace DesktopPet -Name RecycleBin -MemberDefinition '[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHEmptyRecycleBin(IntPtr window, string root, uint flags);'
[void][DesktopPet.RecycleBin]::SHEmptyRecycleBin([IntPtr]::Zero, $null, 7)
@{ left = @((New-Object -ComObject Shell.Application).Namespace(10).Items()).Count } | ConvertTo-Json -Compress`, 120_000);
    return left ? { error: `还剩 ${left} 个没清掉（可能正被用着）。`, ok: false } : { ok: true };
  }

  return { empty, list, matches, restore };
}

module.exports = { createRecycleBinService };
