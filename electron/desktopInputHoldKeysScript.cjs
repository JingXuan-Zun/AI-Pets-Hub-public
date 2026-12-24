const { createBaseInputPowerShell } = require('./desktopInputBaseScript.cjs');
const { createForegroundGuardPowerShell } = require('./desktopInputForegroundGuard.cjs');
const { MAX_HOLD_MS, splitHotkey, virtualKeyFromToken } = require('./desktopInputRules.cjs');

/** Keeps keys down for a while (“按住 W 三秒”, games). With scan codes, which games read; always let go. */
function createHoldKeysScript(options) {
  const tokens = splitHotkey(options.keys);
  const virtualKeys = tokens.map(virtualKeyFromToken).filter((value) => value !== null);
  if (!virtualKeys.length || virtualKeys.length !== tokens.length) return null;
  const holdMs = Math.min(MAX_HOLD_MS, Math.max(50, Math.round(Number(options.holdMs) || 1000)));

  return createBaseInputPowerShell(String.raw`
${createForegroundGuardPowerShell(options, 'hold_keys')}
Add-Type -Namespace DesktopPet -Name HoldKeys -MemberDefinition '[DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);'
$keys = @(${virtualKeys.join(',')})
try {
  foreach ($key in $keys) { [DesktopPetInput]::keybd_event([byte]$key, [byte][DesktopPet.HoldKeys]::MapVirtualKey([uint32]$key, 0), 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 20 }
  # A real keyboard repeats the last key after half a second; an injected one does not by itself.
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.ElapsedMilliseconds -lt ${holdMs}) {
    Start-Sleep -Milliseconds ([Math]::Max(1, [Math]::Min(40, ${holdMs} - $watch.ElapsedMilliseconds)))
    if ($watch.ElapsedMilliseconds -ge 500 -and $watch.ElapsedMilliseconds -lt ${holdMs}) { $key = $keys[$keys.Length - 1]; [DesktopPetInput]::keybd_event([byte]$key, [byte][DesktopPet.HoldKeys]::MapVirtualKey([uint32]$key, 0), 0, [UIntPtr]::Zero) }
  }
} finally {
  for ($i = $keys.Length - 1; $i -ge 0; $i--) { [DesktopPetInput]::keybd_event([byte]$keys[$i], [byte][DesktopPet.HoldKeys]::MapVirtualKey([uint32]$keys[$i], 0), 0x0002, [UIntPtr]::Zero) }
}
@{ ok = $true; action = 'hold_keys'; heldMs = ${holdMs} } | ConvertTo-Json -Depth 4 -Compress
`);
}

module.exports = { createHoldKeysScript };
