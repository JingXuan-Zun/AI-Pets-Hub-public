const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// Which screens show what, resolution and refresh rate, screens off, wallpaper (12-25). A change that
// may leave the user in front of a black screen goes back by itself unless they say it is fine —
// the way Windows' own settings do it.

/** The card asks for 20 s; this is the last resort (she may still be asking out loud, or be gone). */
const KEEP_SECONDS = 45;

const INTEROP = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct DesktopPetDevMode {
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
  public ushort SpecVersion, DriverVersion, Size, DriverExtra; public uint Fields; public int X, Y; public uint Orientation, FixedOutput;
  public short Color, Duplex, YResolution, TTOption, Collate;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
  public ushort LogPixels; public uint Bits, Width, Height, Flags, Frequency, IcmMethod, IcmIntent, MediaType, DitherType, Reserved1, Reserved2, PanningWidth, PanningHeight;
}
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct DesktopPetDisplayDevice {
  public int Size; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Text; public int Flags;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key;
}
public sealed class DesktopPetDisplayMode { public uint Width; public uint Height; public uint Hz; }
public sealed class DesktopPetDisplay { public string Device; public bool Primary; public int X; public DesktopPetDisplayMode Now; public DesktopPetDisplayMode[] Modes; }
public static class DesktopPetDisplays {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string device, uint index, ref DesktopPetDisplayDevice found, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string device, int mode, ref DesktopPetDevMode found);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsEx(string device, ref DesktopPetDevMode mode, IntPtr window, uint flags, IntPtr extra);
  [DllImport("user32.dll")] static extern int SetDisplayConfig(uint paths, IntPtr path, uint modes, IntPtr mode, uint flags);
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, byte[] path, ref uint modes, byte[] mode, out int topology);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SystemParametersInfo(uint action, uint size, StringBuilder text, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SystemParametersInfo(uint action, uint size, string text, uint flags);
  static DesktopPetDevMode Empty() { return new DesktopPetDevMode { Size = (ushort)Marshal.SizeOf(typeof(DesktopPetDevMode)) }; }
  static DesktopPetDisplayMode Short(DesktopPetDevMode mode) { return new DesktopPetDisplayMode { Width = mode.Width, Height = mode.Height, Hz = mode.Frequency }; }
  public static DesktopPetDisplay[] List() {
    var displays = new List<DesktopPetDisplay>();
    var device = new DesktopPetDisplayDevice { Size = Marshal.SizeOf(typeof(DesktopPetDisplayDevice)) };
    for (uint i = 0; EnumDisplayDevices(null, i, ref device, 0); i++) {
      if ((device.Flags & 1) == 0) continue;
      var now = Empty(); if (!EnumDisplaySettings(device.Name, -1, ref now)) continue;
      var modes = new List<DesktopPetDisplayMode>(); var seen = new HashSet<string>(); var mode = Empty();
      for (int m = 0; EnumDisplaySettings(device.Name, m, ref mode); m++) if (mode.Bits == now.Bits && seen.Add(mode.Width + "x" + mode.Height + "@" + mode.Frequency)) modes.Add(Short(mode));
      displays.Add(new DesktopPetDisplay { Device = device.Name, Primary = (device.Flags & 4) != 0, X = now.X, Now = Short(now), Modes = modes.ToArray() });
    }
    return displays.ToArray();
  }
  public static int SetMode(string device, uint width, uint height, uint hz) {
    var mode = Empty(); if (!EnumDisplaySettings(device, -1, ref mode)) return -100;
    mode.Width = width; mode.Height = height; mode.Frequency = hz; mode.Fields = 0x80000 | 0x100000 | 0x400000;
    int tested = ChangeDisplaySettingsEx(device, ref mode, IntPtr.Zero, 2, IntPtr.Zero); if (tested != 0) return tested;
    return ChangeDisplaySettingsEx(device, ref mode, IntPtr.Zero, 1, IntPtr.Zero);
  }
  public static int Topology() { uint paths, modes; if (GetDisplayConfigBufferSizes(4, out paths, out modes) != 0) return 0; int topology; return QueryDisplayConfig(4, ref paths, new byte[paths * 72], ref modes, new byte[modes * 64], out topology) == 0 ? topology : 0; }
  public static int SetTopology(uint topology) { return SetDisplayConfig(0, IntPtr.Zero, 0, IntPtr.Zero, topology | 0x80); }
  public static void ScreensOff() { PostMessage(new IntPtr(0xffff), 0x112, new IntPtr(0xF170), new IntPtr(2)); }
  public static string Wallpaper() { var text = new StringBuilder(520); return SystemParametersInfo(0x73, 520, text, 0) ? text.ToString() : ""; }
  public static bool SetWallpaper(string file) { return SystemParametersInfo(0x14, 0, file, 3); }
}
"@
`;
const LIST = '$displays = [DesktopPetDisplays]::List(); @{ topology = [DesktopPetDisplays]::Topology(); displays = @($displays | ForEach-Object { @{ device = $_.Device; primary = $_.Primary; x = $_.X; now = @{ width = $_.Now.Width; height = $_.Now.Height; hz = $_.Now.Hz }; modes = @($_.Modes | ForEach-Object { "$($_.Width)x$($_.Height)@$($_.Hz)" }) } }) } | ConvertTo-Json -Depth 5 -Compress';

const PROJECTIONS = { clone: 2, extend: 4, external: 8, internal: 1 };
const quote = (value) => `'${String(value).replace(/'/gu, "''")}'`;

/** The screen the words mean: 主屏 (default), 副屏, or a number from the left. */
function pickDisplay(displays, words) {
  const text = String(words ?? '').trim();
  const primary = displays.find((display) => display.primary) ?? displays[0];
  if (!text || /主|primary/iu.test(text)) return primary;
  if (/副|第二|外接|secondary/iu.test(text)) return displays.find((display) => display !== primary);
  return [...displays].sort((a, b) => a.x - b.x)[Number(/\d+/u.exec(text)?.[0]) - 1];
}

/** The mode asked for, out of the ones this screen can show; the highest refresh rate that fits. */
function pickMode(display, { height, hz, width }) {
  const modes = display.modes.map((mode) => { const [size, rate] = mode.split('@'); const [w, h] = size.split('x').map(Number); return { height: h, hz: Number(rate), width: w }; });
  const sized = modes.filter((mode) => mode.width === (width ?? display.now.width) && mode.height === (height ?? display.now.height));
  if (!sized.length) return null;
  // 59 and 60, 143 and 144 are the same thing to people.
  if (hz) return sized.filter((mode) => Math.abs(mode.hz - hz) <= 1).sort((a, b) => Math.abs(a.hz - hz) - Math.abs(b.hz - hz))[0] ?? null;
  return sized.sort((a, b) => b.hz - a.hz)[0];
}

function createDisplaySettingsService({ checkPicture = () => null, dryRun = isDryRun(), log, platform = process.platform, runScript, setTimer = setTimeout } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  const run = (script = '') => runJson(`${INTEROP}\n${script}\n${LIST}`, 20_000);
  /** The change that goes back unless it is kept. */
  let pending = null;
  let wallpaperBefore = '';

  function undoLater(script) {
    pending?.cancel();
    const entry = { undone: false };
    const timer = setTimer(async () => { entry.undone = true; pending = null; log?.('display', { undone: true }); await run(script).catch(() => {}); }, KEEP_SECONDS * 1000);
    entry.cancel = () => clearTimeout(timer);
    entry.undo = async () => { clearTimeout(timer); pending = null; await run(script); };
    pending = entry;
  }

  async function mode({ height, hz, screen, width }) {
    const { displays } = await run();
    const asked = pickDisplay(displays, screen);
    if (!asked) return { error: 'no-screen', ok: false };
    // No screen named and the main one cannot do it (165 Hz): the one that can is meant.
    const display = pickMode(asked, { height, hz, width }) || screen ? asked : displays.find((entry) => pickMode(entry, { height, hz, width })) ?? asked;
    const wanted = pickMode(display, { height, hz, width });
    const used = displays.length > 1 ? (display.primary ? '主屏' : '副屏') : '屏幕';
    const choices = width ? [...new Set(display.modes.map((entry) => entry.split('@')[0]))].slice(-14) : [...new Set(display.modes.filter((entry) => entry.startsWith(`${display.now.width}x${display.now.height}@`)).map((entry) => `${entry.split('@')[1]} Hz`))];
    if (!wanted) return { choices, error: 'no-mode', now: display.now, ok: false, used };
    if (wanted.width === display.now.width && wanted.height === display.now.height && wanted.hz === display.now.hz) return { already: true, now: display.now, ok: true, used };
    if (dryRun) return { dryRun, now: wanted, ok: true, used };
    const set = (target) => `$code = [DesktopPetDisplays]::SetMode(${quote(display.device)}, ${target.width}, ${target.height}, ${target.hz})`;
    const after = await run(`${set(wanted)}\nif ($code -ne 0) { throw "display refused $code" }\nStart-Sleep -Milliseconds 800`);
    const now = after.displays.find((entry) => entry.device === display.device)?.now;
    undoLater(set(display.now));
    return { needsKeep: KEEP_SECONDS, now, ok: now?.width === wanted.width && now?.height === wanted.height, used };
  }

  async function projection({ value }) {
    const wanted = PROJECTIONS[value];
    if (!wanted) return { error: `不支持：${value}`, ok: false };
    const before = await run();
    if (before.topology === wanted) return { already: true, ok: true };
    if (dryRun) return { dryRun, ok: true };
    const after = await run(`$code = [DesktopPetDisplays]::SetTopology(${wanted})\nif ($code -ne 0) { throw "display refused $code" }\nStart-Sleep -Milliseconds 1500`);
    if (before.topology) undoLater(`[void][DesktopPetDisplays]::SetTopology(${before.topology})`);
    return { count: after.displays.length, needsKeep: before.topology ? KEEP_SECONDS : undefined, ok: after.topology === wanted };
  }

  async function wallpaper({ value }) {
    const file = value === 'previous' ? wallpaperBefore : value;
    if (!file) return { error: 'no-previous', ok: false };
    const problem = checkPicture(file);
    if (problem) return { error: problem, ok: false };
    if (dryRun) return { dryRun, ok: true };
    const result = await runJson(`${INTEROP}\n$before = [DesktopPetDisplays]::Wallpaper()\n$done = [DesktopPetDisplays]::SetWallpaper(${quote(file)})\n@{ before = $before; done = $done; now = [DesktopPetDisplays]::Wallpaper() } | ConvertTo-Json -Compress`);
    if (result.done) wallpaperBefore = result.before;
    return result.done && result.now.toLowerCase() === file.toLowerCase() ? { ok: true, path: file } : { error: '壁纸没有换成。', ok: false };
  }

  const actions = {
    keep: async () => { if (!pending) return { error: 'gone-back', ok: false }; pending.cancel(); pending = null; return { ok: true }; },
    mode,
    projection,
    screens_off: async () => {
      if (dryRun) return { dryRun, ok: true };
      // A moment later, so her answer still arrives and the hand is off the mouse.
      setTimer(() => { void runJson(`${INTEROP}\n[DesktopPetDisplays]::ScreensOff()\n@{ ok = $true } | ConvertTo-Json -Compress`).catch(() => {}); }, 3000);
      return { ok: true };
    },
    status: async () => { const state = await run(); return { displays: state.displays.map(({ modes: _modes, ...display }) => display), ok: true, projection: Object.keys(PROJECTIONS).find((name) => PROJECTIONS[name] === state.topology) ?? '' }; },
    undo: async () => { if (!pending) return { ok: true }; await pending.undo(); return { ok: true }; },
    wallpaper,
  };

  return async function control(request = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    if (!Object.hasOwn(actions, request.action)) return { error: `不支持的动作：${request.action}`, ok: false };
    try {
      const result = await actions[request.action](request);
      log?.('display', { action: request.action, ok: result.ok });
      return result;
    } catch (error) {
      return /display refused/u.test(String(error?.message)) ? { error: '显示器或显卡不接受这个设置。', ok: false } : failure(error);
    }
  };
}

module.exports = { createDisplaySettingsService, pickDisplay, pickMode };
