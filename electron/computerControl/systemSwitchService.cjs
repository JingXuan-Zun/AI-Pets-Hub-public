const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// The switches of Windows itself (12-25): Bluetooth, Wi-Fi, dark mode, do not disturb, night light,
// power plan, staying awake, Chinese / English input. Each is read back after the change.

const AWAIT = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' })[0]
function Wait-DesktopPetOperation($operation, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation)); if (-not $task.Wait(8000)) { throw 'Windows did not answer.' }; $task.Result }
$radioType = [Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime]
$accessType = [Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime]
[void](Wait-DesktopPetOperation ($radioType::RequestAccessAsync()) $accessType)
function Get-DesktopPetRadios { Wait-DesktopPetOperation ($radioType::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]) }
`;
const RADIO_LIST = "@{ radios = @(Get-DesktopPetRadios | ForEach-Object { @{ kind = [string]$_.Kind; on = ([string]$_.State -eq 'On'); state = [string]$_.State } }) } | ConvertTo-Json -Depth 4 -Compress";

const THEME_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
const NIGHT_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CloudStore\\Store\\DefaultAccount\\Current\\default$windows.data.bluelightreduction.bluelightreductionstate\\windows.data.bluelightreduction.bluelightreductionstate';

// Windows gives programs no official switch for do not disturb; this is the interface its own
// settings page uses (the same since Windows 10).
const QUIET = String.raw`
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
[ComImport, Guid("6bff4732-81ec-4ffb-ae67-b6c1bc29631f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IDesktopPetQuietHours { [PreserveSig] int Get([MarshalAs(UnmanagedType.LPWStr)] out string id); [PreserveSig] int Set([MarshalAs(UnmanagedType.LPWStr)] string id); }
[ComImport, Guid("f53321fa-34f8-4b7f-b9a3-361877cb94cf")] public class DesktopPetQuietHoursClass { }
public static class DesktopPetQuiet {
  public static string Get() { string id; int code = ((IDesktopPetQuietHours)new DesktopPetQuietHoursClass()).Get(out id); if (code != 0) Marshal.ThrowExceptionForHR(code); return id ?? ""; }
  public static void Set(string id) { Marshal.ThrowExceptionForHR(((IDesktopPetQuietHours)new DesktopPetQuietHoursClass()).Set(id)); }
}
"@
`;

const POWER = String.raw`
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public sealed class DesktopPetPowerPlan { public string Id; public string Name; public bool Active; }
public static class DesktopPetPower {
  [DllImport("powrprof.dll")] static extern uint PowerEnumerate(IntPtr root, IntPtr scheme, IntPtr group, uint access, uint index, ref Guid found, ref uint size);
  [DllImport("powrprof.dll", CharSet = CharSet.Unicode)] static extern uint PowerReadFriendlyName(IntPtr root, ref Guid scheme, IntPtr group, IntPtr setting, StringBuilder name, ref uint size);
  [DllImport("powrprof.dll")] static extern uint PowerGetActiveScheme(IntPtr root, out IntPtr scheme);
  [DllImport("powrprof.dll")] static extern uint PowerSetActiveScheme(IntPtr root, ref Guid scheme);
  public static DesktopPetPowerPlan[] List() {
    IntPtr now; PowerGetActiveScheme(IntPtr.Zero, out now); var active = (Guid)Marshal.PtrToStructure(now, typeof(Guid));
    var plans = new List<DesktopPetPowerPlan>(); var id = Guid.Empty; uint size = 16;
    for (uint i = 0; PowerEnumerate(IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 16, i, ref id, ref size) == 0; i++) { size = 16; uint length = 1024; var name = new StringBuilder(512); PowerReadFriendlyName(IntPtr.Zero, ref id, IntPtr.Zero, IntPtr.Zero, name, ref length); plans.Add(new DesktopPetPowerPlan { Id = id.ToString(), Name = name.ToString(), Active = id == active }); }
    return plans.ToArray();
  }
  public static void Use(string id) { var plan = new Guid(id); PowerSetActiveScheme(IntPtr.Zero, ref plan); }
}
"@
`;
const PLANS = '@{ plans = @([DesktopPetPower]::List() | ForEach-Object { @{ id = $_.Id; name = $_.Name; active = $_.Active } }) } | ConvertTo-Json -Depth 4 -Compress';
const PLAN_WORDS = [
  { asked: /高性能|性能|游戏|performance/iu, names: [/高性能|performance/iu, /卓越|turbo|极速|增强/iu] },
  { asked: /狂暴|极速|turbo|卓越|最强/iu, names: [/turbo|卓越|极速|ultimate/iu, /高性能|performance/iu] },
  { asked: /省电|节能|saver/iu, names: [/节能|省电|saver/iu, /silent|安静|静音/iu] },
  { asked: /安静|静音|silent|quiet/iu, names: [/silent|安静|静音|quiet/iu, /节能|省电|saver/iu] },
  { asked: /平衡|默认|正常|balanced/iu, names: [/平衡|balanced/iu] },
];

/** The plan the words mean: its own name first, then what kind it is. */
function pickPlan(plans, words) {
  const text = String(words ?? '').trim().toLowerCase();
  if (!text) return null;
  const named = plans.find((plan) => plan.name.toLowerCase() === text) ?? plans.find((plan) => plan.name.toLowerCase().includes(text));
  if (named) return named;
  const kind = PLAN_WORDS.find((entry) => entry.asked.test(text));
  for (const pattern of kind?.names ?? []) { const plan = plans.find((entry) => pattern.test(entry.name)); if (plan) return plan; }
  return null;
}

/** The stored state of night light with the switch turned over; null when Windows never made a full one. */
function turnNightLight(bytes, on) {
  const isOn = bytes.length === 43 && bytes[18] === 0x15;
  if (!(bytes.length === 43 && isOn) && !(bytes.length === 41 && bytes[18] === 0x13)) return null;
  if (isOn === on) return bytes;
  const next = on ? [...bytes.slice(0, 23), 0x10, 0x00, ...bytes.slice(23)] : [...bytes.slice(0, 23), ...bytes.slice(25)];
  next[18] = on ? 0x15 : 0x13;
  // A changed counter tells Windows that this is new.
  for (let index = 10; index < 15; index += 1) if (next[index] !== 0xff) { next[index] += 1; break; }
  return next;
}

const SETTINGS_PAGES = {
  about: 'about', apps: 'appsfeatures', bluetooth: 'bluetooth', camera: 'privacy-webcam', colors: 'colors', datetime: 'dateandtime', defaultapps: 'defaultapps', display: 'display', focus: 'quiethours', gaming: 'gaming-gamebar',
  home: '', keyboard: 'typing', language: 'regionlanguage', lockscreen: 'lockscreen', microphone: 'privacy-microphone', mouse: 'mousetouchpad', network: 'network-status', nightlight: 'nightlight', notifications: 'notifications', power: 'powersleep',
  printers: 'printers', privacy: 'privacy', proxy: 'network-proxy', sound: 'sound', startupapps: 'startupapps', storage: 'storagesense', taskbar: 'taskbar', themes: 'themes', touchpad: 'devices-touchpad', update: 'windowsupdate', vpn: 'network-vpn', wallpaper: 'personalization-background', wifi: 'network-wifi',
};

function createSystemSwitchService({ dryRun = isDryRun(), log, openExternal, platform = process.platform, powerSaveBlocker, runScript, setTimer = setTimeout } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  let awake = null;

  async function radio(kinds, on) {
    const before = (await runJson(`${AWAIT}\n${RADIO_LIST}`, 15_000)).radios.filter((entry) => kinds.includes(entry.kind));
    if (!before.length) return { error: 'no-device', ok: false };
    if (on === undefined) return { ok: true, on: before.some((entry) => entry.on) };
    if (before.every((entry) => entry.on === on)) return { already: true, ok: true, on };
    if (dryRun) return { dryRun, ok: true, on };
    const { radios } = await runJson(`${AWAIT}
foreach ($radio in Get-DesktopPetRadios) { if (@(${kinds.map((kind) => `'${kind}'`).join(', ')}) -contains [string]$radio.Kind) { [void](Wait-DesktopPetOperation ($radio.SetStateAsync([Windows.Devices.Radios.RadioState,Windows.System.Devices,ContentType=WindowsRuntime]::${on ? 'On' : 'Off'})) $accessType) } }
Start-Sleep -Milliseconds 600
${RADIO_LIST}`, 20_000);
    const done = radios.filter((entry) => kinds.includes(entry.kind)).every((entry) => entry.on === on);
    return done ? { ok: true, on } : { error: 'Windows 没有让改（可能有物理开关，或者被飞行模式关着）。', ok: false };
  }

  async function theme(dark) {
    const { now } = await runJson(`@{ now = [int](Get-ItemProperty '${THEME_KEY}').AppsUseLightTheme } | ConvertTo-Json -Compress`);
    if (dark === undefined) return { ok: true, on: now === 0 };
    if ((now === 0) === dark) return { already: true, ok: true, on: dark };
    if (dryRun) return { dryRun, ok: true, on: dark };
    const after = await runJson(`$value = ${dark ? 0 : 1}
Set-ItemProperty '${THEME_KEY}' AppsUseLightTheme $value -Type DWord
Set-ItemProperty '${THEME_KEY}' SystemUsesLightTheme $value -Type DWord
Add-Type -Namespace DesktopPet -Name Broadcast -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, string l, uint flags, uint timeout, out IntPtr result);'
$result = [IntPtr]::Zero; [void][DesktopPet.Broadcast]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [IntPtr]::Zero, 'ImmersiveColorSet', 2, 1000, [ref]$result)
@{ now = [int](Get-ItemProperty '${THEME_KEY}').AppsUseLightTheme } | ConvertTo-Json -Compress`, 15_000);
    return { ok: (after.now === 0) === dark, on: dark };
  }

  async function quiet(on) {
    const isOn = (id) => Boolean(id) && !/Unrestricted$/u.test(id);
    const { id } = await runJson(`${QUIET}\n@{ id = [DesktopPetQuiet]::Get() } | ConvertTo-Json -Compress`);
    if (on === undefined) return { ok: true, on: isOn(id) };
    if (isOn(id) === on) return { already: true, ok: true, on };
    if (dryRun) return { dryRun, ok: true, on };
    const after = await runJson(`${QUIET}\n[DesktopPetQuiet]::Set('Microsoft.QuietHoursProfile.${on ? 'PriorityOnly' : 'Unrestricted'}')\nStart-Sleep -Milliseconds 300\n@{ id = [DesktopPetQuiet]::Get() } | ConvertTo-Json -Compress`);
    return isOn(after.id) === on ? { ok: true, on } : { error: 'Windows 没有接受。', ok: false };
  }

  async function nightLight(on) {
    const { bytes } = await runJson(`$data = (Get-ItemProperty '${NIGHT_KEY.replace(/'/gu, "''")}' -ErrorAction SilentlyContinue).Data; @{ bytes = @($data | ForEach-Object { [int]$_ }) } | ConvertTo-Json -Compress`);
    const isOn = bytes.length === 43 && bytes[18] === 0x15;
    if (on === undefined) return { ok: true, on: isOn };
    if (isOn === on) return { already: true, ok: true, on };
    const next = turnNightLight(bytes, on);
    // Never switched on before on this computer: only its settings page can make the first state.
    if (!next) return { error: 'needs-page', ok: false };
    if (dryRun) return { dryRun, ok: true, on };
    await runJson(`Set-ItemProperty '${NIGHT_KEY}' Data ([byte[]]@(${next.join(',')})) -Type Binary\n@{ ok = $true } | ConvertTo-Json -Compress`);
    return { ok: true, on };
  }

  async function powerPlan(words) {
    const { plans } = await runJson(`${POWER}\n${PLANS}`);
    const names = plans.map((plan) => plan.name);
    const active = plans.find((plan) => plan.active)?.name;
    if (!words) return { choices: names, ok: true, used: active };
    const plan = pickPlan(plans, words);
    if (!plan) return { choices: names, error: 'no-plan', ok: false, used: active };
    if (plan.active) return { already: true, ok: true, used: plan.name };
    if (dryRun) return { dryRun, ok: true, used: plan.name };
    const after = await runJson(`${POWER}\n[DesktopPetPower]::Use('${plan.id}')\nStart-Sleep -Milliseconds 200\n${PLANS}`);
    return after.plans.find((entry) => entry.id === plan.id)?.active ? { ok: true, used: plan.name } : { error: '电脑没有接受。', ok: false, used: active };
  }

  function stayAwake(on, minutes) {
    if (on === undefined) return { minutes: awake?.until ? Math.max(1, Math.round((awake.until - Date.now()) / 60_000)) : undefined, ok: true, on: Boolean(awake) };
    if (awake) { clearTimeout(awake.timer); powerSaveBlocker.stop(awake.id); awake = null; }
    if (!on) return { ok: true, on };
    const id = powerSaveBlocker.start('prevent-display-sleep');
    const length = Number.isFinite(Number(minutes)) && Number(minutes) > 0 ? Math.min(24 * 60, Number(minutes)) : null;
    awake = { id, timer: length ? setTimer(() => { powerSaveBlocker.stop(id); awake = null; }, length * 60_000) : undefined, until: length ? Date.now() + length * 60_000 : null };
    return { minutes: length ?? undefined, ok: powerSaveBlocker.isStarted(id), on };
  }

  async function inputMethod(language, hwnd) {
    const wanted = language === 'english' ? 0 : 1;
    const { mode } = await runJson(`Add-Type -Namespace DesktopPet -Name InputMethod -MemberDefinition '[DllImport("imm32.dll")] public static extern IntPtr ImmGetDefaultIMEWnd(IntPtr window); [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);'
$inputWindow = [DesktopPet.InputMethod]::ImmGetDefaultIMEWnd([IntPtr]${Number(hwnd) || 0}); $result = [IntPtr]::Zero
${dryRun || language === undefined ? '' : `[void][DesktopPet.InputMethod]::SendMessageTimeout($inputWindow, 0x283, [IntPtr]2, [IntPtr]${wanted}, 2, 500, [ref]$result); Start-Sleep -Milliseconds 100`}
[void][DesktopPet.InputMethod]::SendMessageTimeout($inputWindow, 0x283, [IntPtr]1, [IntPtr]::Zero, 2, 500, [ref]$result)
@{ mode = [int]($result.ToInt64() -band 1) } | ConvertTo-Json -Compress`);
    if (dryRun) return { dryRun, ok: true };
    return language === undefined || mode === wanted ? { ok: true, on: mode === 1 } : { error: '这个输入法不听系统的，要按它自己的切换键（一般是 Shift）。', ok: false };
  }

  const actions = {
    airplane: ({ on }) => radio(['WiFi', 'Bluetooth', 'MobileBroadband'], on === undefined ? undefined : !on).then((result) => (result.on === undefined ? result : { ...result, on: !result.on })),
    awake: ({ minutes, on }) => stayAwake(on, minutes),
    bluetooth: ({ on }) => radio(['Bluetooth'], on),
    dark_mode: ({ on }) => theme(on),
    do_not_disturb: ({ on }) => quiet(on),
    input_method: ({ hwnd, value }) => inputMethod(value, hwnd),
    night_light: ({ on }) => nightLight(on),
    power_plan: ({ value }) => powerPlan(value),
    settings_page: async ({ value }) => {
      if (!Object.hasOwn(SETTINGS_PAGES, value)) return { choices: Object.keys(SETTINGS_PAGES), error: 'no-page', ok: false };
      if (!dryRun) await openExternal(`ms-settings:${SETTINGS_PAGES[value]}`);
      return { dryRun: dryRun || undefined, ok: true };
    },
    wifi: ({ on }) => radio(['WiFi'], on),
  };

  return async function control({ action, ...request } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (!Object.hasOwn(actions, action)) return { error: `不支持：${action}`, ok: false };
    try {
      const result = await actions[action](request);
      log?.('switch', { action, ok: result.ok, on: result.on });
      return result;
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { SETTINGS_PAGES, createSystemSwitchService, pickPlan, turnNightLight };
