const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');

// What the older window control (state / snap, appLauncher/windowControlOperation.cjs) does not do:
// keep a window on top, show the desktop and bring everything back, and say which window the user
// means by "这个窗口" while they talk to her (the front one that is not hers).

const INTEROP = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public sealed class DesktopPetArrangeWindow { public long Hwnd; public int Pid; public string Title; public bool Minimized; public bool OnTop; }
public static class DesktopPetArrange {
  delegate bool WindowProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  const int ExStyle = -20, ToolWindow = 0x80, TopMost = 0x8, NoActivate = 0x08000000;
  /** Windows the user works with, front to back. */
  public static DesktopPetArrangeWindow[] List() {
    var found = new List<DesktopPetArrangeWindow>();
    EnumWindows((window, data) => {
      if (!IsWindowVisible(window)) return true;
      int style = GetWindowLong(window, ExStyle);
      if ((style & ToolWindow) != 0 || (style & NoActivate) != 0) return true;
      int cloaked; if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      var title = new StringBuilder(300); GetWindowText(window, title, 300);
      if (title.Length == 0) return true;
      var kind = new StringBuilder(100); GetClassName(window, kind, 100);
      string name = kind.ToString();
      if (name == "Progman" || name == "WorkerW" || name == "Shell_TrayWnd") return true;
      int pid; GetWindowThreadProcessId(window, out pid);
      found.Add(new DesktopPetArrangeWindow { Hwnd = window.ToInt64(), Pid = pid, Title = title.ToString(), Minimized = IsIconic(window), OnTop = (style & TopMost) != 0 });
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  public static void Show(long window, int command) { ShowWindowAsync(new IntPtr(window), command); }
  public static bool SetOnTop(long window, bool on) {
    var handle = new IntPtr(window);
    // Position and size stay (0x3), no focus change (0x10).
    SetWindowPos(handle, new IntPtr(on ? -1 : -2), 0, 0, 0, 0, 0x13);
    return ((GetWindowLong(handle, ExStyle) & TopMost) != 0) == on;
  }
}
"@
`;
const LIST = '@{ windows = @([DesktopPetArrange]::List() | ForEach-Object { @{ hwnd = $_.Hwnd; pid = $_.Pid; title = $_.Title; minimized = $_.Minimized; onTop = $_.OnTop } }) } | ConvertTo-Json -Depth 4 -Compress';

function createWindowArrangeService({ dryRun = isDryRun(), log, ownPid = process.pid, platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  /** Minimised by "显示桌面", for "窗口都恢复". */
  let hidden = [];
  const list = async (script = '') => (await runJson(`${INTEROP}\n${script}\n${LIST}`)).windows.filter((window) => window.pid !== ownPid);

  async function showDesktop() {
    const open = (await list()).filter((window) => !window.minimized);
    if (!open.length) return { already: true, count: 0, ok: true };
    if (dryRun) return { count: open.length, dryRun, ok: true };
    // 6: minimise and activate the next one; back to front, so the order comes back as it was.
    const after = await list(`${[...open].reverse().map((window) => `[DesktopPetArrange]::Show(${window.hwnd}, 6)`).join('\n')}\nStart-Sleep -Milliseconds 450`);
    const left = after.filter((window) => !window.minimized && open.some((entry) => entry.hwnd === window.hwnd));
    hidden = open.filter((window) => !left.some((entry) => entry.hwnd === window.hwnd)).map((window) => window.hwnd);
    log?.('window arrange', { action: 'show_desktop', left: left.length, minimized: hidden.length });
    return { count: hidden.length, left: left.map((window) => window.title), ok: hidden.length > 0 };
  }

  async function restoreAll() {
    const now = await list();
    const back = now.filter((window) => window.minimized && hidden.includes(window.hwnd));
    if (!back.length) return { error: 'nothing-hidden', ok: false };
    if (dryRun) return { count: back.length, dryRun, ok: true };
    const order = hidden.filter((hwnd) => back.some((window) => window.hwnd === hwnd));
    await list(`${[...order].reverse().map((hwnd) => `[DesktopPetArrange]::Show(${hwnd}, 9)`).join('\n')}\nStart-Sleep -Milliseconds 300`);
    hidden = [];
    return { count: back.length, ok: true };
  }

  async function onTop(hwnd, on) {
    const target = (await list()).find((window) => window.hwnd === Number(hwnd));
    if (!target) return { error: 'no-window', ok: false };
    if (dryRun) return { dryRun, ok: true, title: target.title };
    const { done } = await runJson(`${INTEROP}\n@{ done = [DesktopPetArrange]::SetOnTop(${target.hwnd}, $${Boolean(on)}) } | ConvertTo-Json -Compress`);
    // A window run as administrator does not let others move it.
    return done ? { ok: true, title: target.title } : { error: 'refused', ok: false, title: target.title };
  }

  return async function control({ action, hwnd } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    try {
      if (action === 'show_desktop') return await showDesktop();
      if (action === 'restore_all') return await restoreAll();
      if (action === 'on_top' || action === 'not_on_top') return await onTop(hwnd, action === 'on_top');
      if (action === 'front') {
        const front = (await list()).find((window) => !window.minimized);
        return front ? { hwnd: front.hwnd, ok: true, title: front.title } : { error: 'no-window', ok: false };
      }
      return { error: `不支持的动作：${action}`, ok: false };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createWindowArrangeService };
