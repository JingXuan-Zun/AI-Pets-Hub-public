// What she is about to do, shown on the screen; and a way to stop her at once (2026-12-17, after
// OpenAI Skydive: "see what it's doing, stop it at any time").
//
// 1. Marker: before she clicks, a circle in her colour and a few words are drawn where she will
//    click, on a transparent, click-through window above everything. The window is excluded from
//    screen capture, so her own screenshots never show it.
// 2. Double Esc: while a task runs, pressing Esc twice quickly stops it. The key is only READ
//    (GetAsyncKeyState), never taken: Esc still works in every app. Her own Esc presses are ignored
//    (the renderer mutes the watch while she sends keys).
const { app, BrowserWindow, screen } = require('electron');
const { spawn } = require('child_process');

const MARKER_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;}
.m{position:absolute;pointer-events:none;transform:translate(-50%,-50%);transition:opacity .35s ease;}
.ring{width:44px;height:44px;border-radius:50%;border:3px solid var(--c);box-shadow:0 0 12px var(--c),inset 0 0 8px var(--c);animation:pop .35s ease-out;}
.dot{position:absolute;left:50%;top:50%;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;background:var(--c);}
.label{position:absolute;left:30px;top:-34px;white-space:nowrap;font:600 14px "Microsoft YaHei UI",sans-serif;color:#fff;background:var(--c);padding:4px 10px;border-radius:12px;box-shadow:0 2px 10px rgba(0,0,0,.25);}
@keyframes pop{from{transform:scale(1.8);opacity:0}to{transform:scale(1);opacity:1}}
</style></head><body><script>
window.__mark = (x, y, label, color, ttl) => {
  const el = document.createElement('div');
  el.className = 'm'; el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.setProperty('--c', color);
  el.innerHTML = '<div class="ring"></div><div class="dot"></div>' + (label ? '<div class="label"></div>' : '');
  if (label) el.querySelector('.label').textContent = label;
  document.body.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; }, ttl);
  setTimeout(() => el.remove(), ttl + 400);
};
</script></body></html>`;

const DEFAULT_COLOR = '#ec4899';
const DEFAULT_TTL_MS = 1400;
const ESC_WINDOW_MS = 700;

function createActionMarkerService({ log = () => undefined } = {}) {
  /** One overlay per display, reused. */
  const overlays = new Map();
  let hideTimer = null;

  const overlayFor = async (display) => {
    const existing = overlays.get(display.id);
    if (existing && !existing.isDestroyed()) return existing;
    const win = new BrowserWindow({
      ...display.bounds,
      alwaysOnTop: true,
      focusable: false,
      frame: false,
      hasShadow: false,
      resizable: false,
      show: false,
      skipTaskbar: true,
      transparent: true,
      // Only draws what the main process tells it: no preload, no Node, sandboxed.
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
    // Not in screenshots: her own looks at the screen must not see her marker.
    win.setContentProtection(true);
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(MARKER_HTML)}`);
    // Windows fits a new window to the work area (it came out short of the taskbar): cover the
    // whole display, so a click near the taskbar is marked too.
    win.setBounds(display.bounds);
    overlays.set(display.id, win);
    return win;
  };

  /** point: native screen pixels (what the desktop tools use). */
  const show = async ({ x, y, label = '', color = DEFAULT_COLOR, ttlMs = DEFAULT_TTL_MS } = {}) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'bad point' };
    const dip = process.platform === 'win32' ? screen.screenToDipPoint({ x, y }) : { x, y };
    const display = screen.getDisplayNearestPoint(dip);
    const win = await overlayFor(display);
    if (!win.isVisible()) {
      win.showInactive();
      win.setBounds(display.bounds);
    }
    const ttl = Math.max(400, Math.min(5000, Number(ttlMs) || DEFAULT_TTL_MS));
    const safeColor = /^#[0-9a-f]{3,8}$/iu.test(String(color)) ? color : DEFAULT_COLOR;
    await win.webContents.executeJavaScript(`window.__mark(${Math.round(dip.x - display.bounds.x)}, ${Math.round(dip.y - display.bounds.y)}, ${JSON.stringify(String(label).slice(0, 24))}, ${JSON.stringify(safeColor)}, ${ttl})`);
    if (hideTimer) clearTimeout(hideTimer);
    // Nothing left on screen a while later: hide the overlays (they stay ready for the next one).
    hideTimer = setTimeout(() => { overlays.forEach((overlay) => { if (!overlay.isDestroyed()) overlay.hide(); }); }, ttl + 800);
    return { ok: true };
  };

  // --- double Esc ---------------------------------------------------------------------------
  let watcher = null;
  let mutedUntil = 0;
  let lastPress = 0;
  const listeners = new Set();

  const startWatch = () => {
    if (watcher || process.platform !== 'win32') return;
    // Edge-detects Esc (VK 0x1B) every 40 ms and prints a line per press.
    const script = [
      'Add-Type -Namespace W -Name K -MemberDefinition \'[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);\'',
      '$down = $false',
      'while ($true) { $now = ([W.K]::GetAsyncKeyState(0x1B) -band 0x8000) -ne 0; if ($now -and -not $down) { [Console]::Out.WriteLine("ESC"); [Console]::Out.Flush() }; $down = $now; Start-Sleep -Milliseconds 40 }',
    ].join('; ');
    watcher = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
    watcher.stdout.setEncoding('utf8');
    watcher.stdout.on('data', (chunk) => {
      for (const line of chunk.split(/\r?\n/u)) {
        if (line.trim() !== 'ESC') continue;
        const now = Date.now();
        if (now < mutedUntil) { lastPress = 0; continue; }
        if (now - lastPress <= ESC_WINDOW_MS) {
          lastPress = 0;
          log('双击 Esc：停止任务');
          listeners.forEach((listener) => listener());
        } else {
          lastPress = now;
        }
      }
    });
    watcher.on('exit', () => { watcher = null; });
  };

  const stopWatch = () => {
    if (!watcher) return;
    try { watcher.kill(); } catch { /* already gone */ }
    watcher = null;
    lastPress = 0;
  };

  return {
    /** Ignore Esc for a moment (she is about to press keys herself). */
    muteStopWatch: (ms) => { mutedUntil = Math.max(mutedUntil, Date.now() + Math.max(0, Math.min(5000, Number(ms) || 0))); },
    onStopRequested: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    setStopWatch: (active) => { if (active) startWatch(); else stopWatch(); return { ok: true, watching: Boolean(watcher) }; },
    show,
    dispose: () => { stopWatch(); overlays.forEach((overlay) => { if (!overlay.isDestroyed()) overlay.destroy(); }); overlays.clear(); },
  };
}

function registerActionMarkerIpc({ ipcMain, registerLoggedHandle, runtimeLogger, service, sendToRenderers }) {
  registerLoggedHandle(ipcMain, runtimeLogger, 'desktop-pet:show-action-marker', async (_event, request) => service.show(request ?? {}), {
    summarizeResult: (result) => ({ ok: Boolean(result?.ok) }),
  });
  registerLoggedHandle(ipcMain, runtimeLogger, 'desktop-pet:set-action-stop-watch', async (_event, request) => service.setStopWatch(Boolean(request?.active)), {
    summarizeResult: (result) => ({ watching: Boolean(result?.watching) }),
  });
  ipcMain.handle('desktop-pet:mute-action-stop-watch', async (_event, request) => { service.muteStopWatch(request?.ms); return { ok: true }; });
  service.onStopRequested(() => sendToRenderers('desktop-pet:action-stop-requested', {}));
  // The Esc watch is a child process: it must not outlive the app.
  app.on('will-quit', () => service.dispose());
}

module.exports = { createActionMarkerService, registerActionMarkerIpc };
