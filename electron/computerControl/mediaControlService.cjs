const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// Play, pause, next, previous for whatever is playing (12-24). Windows keeps a list of players
// (the same one behind the volume flyout): it says what plays, takes the command, and shows
// whether it worked — a media key would only be pressed blindly, and "pause" would start music
// that was not playing. Her own voice is a player too in that list; it is left out.

const OWN_PLAYER = /electron|ai[-. ]?pets/iu;

const SESSIONS = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' })[0]
function Wait-DesktopPetOperation($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait(3000)) { throw 'The player did not answer.' }
  $task.Result
}
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$manager = Wait-DesktopPetOperation ($managerType::RequestAsync()) $managerType
function Read-DesktopPetPlayer($session) {
  $title = ''; $artist = ''
  try { $media = Wait-DesktopPetOperation ($session.TryGetMediaPropertiesAsync()) $propertiesType; $title = [string]$media.Title; $artist = [string]$media.Artist } catch { }
  @{ app = [string]$session.SourceAppUserModelId; status = [string]$session.GetPlaybackInfo().PlaybackStatus; title = $title; artist = $artist }
}
`;

const readScript = () => `${SESSIONS}
$current = $manager.GetCurrentSession()
@{ current = $(if ($current) { [string]$current.SourceAppUserModelId } else { '' }); players = @($manager.GetSessions() | ForEach-Object { Read-DesktopPetPlayer $_ }) } | ConvertTo-Json -Depth 4 -Compress`;

const METHODS = { next: 'TrySkipNextAsync', pause: 'TryPauseAsync', play: 'TryPlayAsync', previous: 'TrySkipPreviousAsync' };

/** Sends the command to these players and waits (2 s at most) until it shows. */
function commandScript(action, apps) {
  // Play and pause show in the status; another song shows in the title.
  const reached = action === 'pause' ? "$now.status -eq 'Paused'"
    : action === 'play' ? "$now.status -eq 'Playing'"
      : '$now.title -and $now.title -ne $before';
  return `${SESSIONS}
$apps = @(${apps.map((app) => `'${app.replace(/'/gu, "''")}'`).join(', ')})
$results = @()
foreach ($session in $manager.GetSessions()) {
  if ($apps -notcontains [string]$session.SourceAppUserModelId) { continue }
  $before = (Read-DesktopPetPlayer $session).title
  $accepted = Wait-DesktopPetOperation ($session.${METHODS[action]}()) ([bool])
  $now = Read-DesktopPetPlayer $session
  $reached = [bool](${reached})
  for ($i = 0; $i -lt 10 -and $accepted -and -not $reached; $i++) {
    Start-Sleep -Milliseconds 200
    $now = Read-DesktopPetPlayer $session
    $reached = [bool](${reached})
  }
  $now.accepted = [bool]$accepted
  $now.reached = $reached
  $results += $now
}
@{ players = @($results) } | ConvertTo-Json -Depth 4 -Compress`;
}

/** Which players to tell what; `done` when there is nothing to do. */
function planMediaCommand(action, { current, players }) {
  const others = players.filter((player) => !OWN_PLAYER.test(player.app));
  if (!others.length) return { none: true };
  const playing = others.filter((player) => player.status === 'Playing');
  // Two at once: "暂停" means silence, so all of them.
  if (action === 'pause') return playing.length ? { targets: playing } : { done: true, players: others };
  const main = playing[0] ?? others.find((player) => player.app === current) ?? others.find((player) => player.status === 'Paused') ?? others[0];
  if (action === 'play' && playing.length) return { done: true, players: playing };
  return { targets: [main] };
}

function createMediaControlService({ dryRun = isDryRun(), log, platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  return async function control({ action } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (action !== 'status' && !METHODS[action]) return { error: `不支持的动作：${action}`, ok: false };
    try {
      const state = await runJson(readScript());
      const players = (state.players ?? []).filter((player) => !OWN_PLAYER.test(player.app));
      if (action === 'status') return { ok: true, players };
      const plan = planMediaCommand(action, { current: state.current, players });
      if (plan.none) return { error: 'no-player', ok: false, players: [] };
      if (plan.done) return { already: true, ok: true, players: plan.players };
      if (dryRun) return { dryRun, ok: true, players: plan.targets };
      const after = await runJson(commandScript(action, plan.targets.map((player) => player.app)), 12_000);
      log?.('media', { accepted: after.players.map((player) => player.accepted), action, reached: after.players.map((player) => player.reached) });
      return { ok: after.players.length > 0 && after.players.every((player) => player.accepted), players: after.players, reached: after.players.every((player) => player.reached) };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { commandScript, createMediaControlService, planMediaCommand };
