const { execFile } = require('child_process');

// Power control (12-03, user: "帮我关电脑"; later the first piece of "she looks after the house
// while I am out"). Shutdown and restart always go through Windows' own shutdown.exe with a
// countdown (at least 10 s; 12-04 user: a minute was too long) that Windows announces and anyone can cancel (shutdown /a, or telling
// her "别关了"). No process is killed by us. Sleep loses nothing and needs no countdown.
// DESKTOP_PET_POWER_DRY_RUN=1: nothing is executed (test copies), the command is returned instead.

const MIN_DELAY_SECONDS = 10;
const MAX_DELAY_SECONDS = 24 * 60 * 60;
// Windows titles of unsaved documents: "*无标题 - 记事本", "文档1.docx* - Word", "未保存".
const UNSAVED_TITLE = /^\*|\*\s*[-–—]|\*$|未保存|unsaved/iu;

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stderr: String(stderr || ''), stdout: String(stdout || '') });
    });
  });
}

function createPowerControlService({ log, platform = process.platform, dryRun = process.env.DESKTOP_PET_POWER_DRY_RUN === '1', exec = run } = {}) {
  /** What we scheduled ourselves (Windows has no simple way to ask). */
  let scheduled = null;

  async function unsavedWindows() {
    const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle }']);
    return result.stdout.split(/\r?\n/u).map((line) => line.trim()).filter((title) => title && UNSAVED_TITLE.test(title)).slice(0, 8);
  }

  async function schedule(kind, delaySeconds, reason, ignoreUnsaved) {
    const seconds = Math.min(MAX_DELAY_SECONDS, Math.max(MIN_DELAY_SECONDS, Math.round(Number(delaySeconds) || MIN_DELAY_SECONDS)));
    if (!ignoreUnsaved) {
      const unsaved = await unsavedWindows();
      if (unsaved.length) return { ok: false, reason: 'unsaved', unsaved };
    }
    const comment = `AI Pets Hub：${reason || (kind === 'restart' ? '角色帮你重启电脑' : '角色帮你关电脑')}（取消：跟她说“别关了”）`.slice(0, 120);
    const args = [kind === 'restart' ? '/r' : '/s', '/t', String(seconds), '/c', comment];
    if (!dryRun) {
      // An earlier countdown would make Windows refuse a new one (error 1190): replace it.
      if (scheduled) await exec('shutdown.exe', ['/a']);
      const result = await exec('shutdown.exe', args);
      if (result.code !== 0) return { error: (result.stderr || result.stdout || `shutdown.exe 退出码 ${result.code}`).trim(), ok: false };
    }
    scheduled = { at: Date.now() + seconds * 1000, kind };
    log?.('power', `${kind} scheduled`, { dryRun, seconds });
    return { at: scheduled.at, dryRun, kind, ok: true, seconds, ...(dryRun ? { command: ['shutdown.exe', ...args] } : {}) };
  }

  async function cancel() {
    const had = scheduled;
    if (!dryRun) {
      const result = await exec('shutdown.exe', ['/a']);
      // 1116: nothing was scheduled.
      if (result.code !== 0 && !had) return { cancelled: false, ok: true, reason: 'nothing-scheduled' };
      if (result.code !== 0 && result.code !== 1116) return { error: (result.stderr || result.stdout).trim(), ok: false };
    }
    scheduled = null;
    log?.('power', 'cancelled', { dryRun });
    return { cancelled: true, dryRun, ok: true, was: had };
  }

  async function sleep() {
    log?.('power', 'sleep', { dryRun });
    if (dryRun) return { dryRun, ok: true };
    // Started after the answer is sent, so her reply still arrives.
    setTimeout(() => {
      void exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"]);
    }, 3000);
    return { ok: true };
  }

  /** The lock screen; nothing closes. A moment later, so her reply still arrives. */
  async function lock() {
    log?.('power', 'lock', { dryRun });
    if (dryRun) return { dryRun, ok: true };
    setTimeout(() => void exec('rundll32.exe', ['user32.dll,LockWorkStation']), 2000);
    return { ok: true };
  }

  async function control(request = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    const action = String(request.action || '');
    if (action === 'shutdown' || action === 'restart') return schedule(action, request.delaySeconds, request.reason, Boolean(request.ignoreUnsaved));
    if (action === 'cancel') return cancel();
    if (action === 'sleep') return sleep();
    if (action === 'lock') return lock();
    if (action === 'status') {
      if (scheduled && scheduled.at < Date.now()) scheduled = null;
      return { ok: true, scheduled };
    }
    return { error: `不支持的动作：${action}`, ok: false };
  }

  return { control };
}

module.exports = { createPowerControlService, MIN_DELAY_SECONDS, UNSAVED_TITLE };
