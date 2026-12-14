const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

// The app's side of the system helper (electron/systemHelper/PetSystemHelper.cs, 2026-12-08):
// install / remove the Windows service (one UAC prompt), its status, handing it the lock-screen
// password once, and asking it to unlock. The password goes renderer → here → the service's pipe
// and nowhere else: never logged, never stored here, never in the chat or a model request.

const PIPE = '\\\\.\\pipe\\ai-pets-hub-system-helper';
const SERVICE = 'AIPetsHubSystemHelper';
const SOURCE = path.join(__dirname, 'systemHelper', 'PetSystemHelper.cs');
const REQUEST_TIMEOUT_MS = 45_000;
const INSTALL_TIMEOUT_MS = 120_000;

function runPowerShell(script, timeout) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { encoding: 'utf8', timeout, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

/** One JSON line to the service and its one-line answer; { ok:false, reason:'not-running' } when it is not there. */
function ask(request, timeout = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let buffer = '';
    let done = false;
    const finish = (value) => { if (!done) { done = true; clearTimeout(timer); socket.destroy(); resolve(value); } };
    const socket = net.connect(PIPE, () => socket.write(`${JSON.stringify(request)}\n`));
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), timeout);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try { finish(JSON.parse(buffer.slice(0, end))); } catch { finish({ ok: false, reason: 'bad-reply' }); }
    });
    socket.on('error', (error) => finish({ ok: false, reason: error.code === 'ENOENT' ? 'not-running' : error.code === 'EACCES' || error.code === 'EPERM' ? 'denied' : 'failed' }));
  });
}

/** The elevated script: build the service from its source (the .NET Framework compiler every Windows 10/11 has), lock its folder, register and start it. */
function installScript(sourceFile, userSid) {
  const q = (value) => `'${String(value).replace(/'/gu, "''")}'`;
  return [
    "$ErrorActionPreference = 'Stop'",
    `$svc = ${q(SERVICE)}`,
    "$dir = Join-Path $env:ProgramData 'AIPetsHub\\SystemHelper'",
    'if (Get-Service $svc -ErrorAction SilentlyContinue) { sc.exe stop $svc | Out-Null; Start-Sleep -Seconds 2 }',
    'New-Item -ItemType Directory -Force $dir | Out-Null',
    "$csc = Join-Path $env:WINDIR 'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'",
    "if (-not (Test-Path $csc)) { exit 11 }",
    `& $csc /nologo /target:exe /platform:anycpu "/out:$dir\\PetSystemHelper.exe" /r:System.ServiceProcess.dll /r:System.Web.Extensions.dll /r:System.Security.dll /r:System.Core.dll ${q(sourceFile)} | Out-Null`,
    'if ($LASTEXITCODE -ne 0) { exit 10 }',
    `Set-Content -Encoding ascii -Path (Join-Path $dir 'owner.sid') -Value ${q(userSid)}`,
    `icacls $dir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ${q(`*${userSid}:(OI)(CI)RX`)} | Out-Null`,
    `if (-not (Get-Service $svc -ErrorAction SilentlyContinue)) { sc.exe create $svc binPath= "\`"$dir\\PetSystemHelper.exe\`" --service" start= auto DisplayName= 'AI Pets Hub System Helper' | Out-Null }`,
    "sc.exe description $svc 'AI Pets Hub: unlocks the screen with the saved password when you ask your character to.' | Out-Null",
    'sc.exe start $svc | Out-Null',
    'exit 0',
  ].join('\n');
}

function uninstallScript() {
  return [
    `$svc = '${SERVICE}'`,
    "$dir = Join-Path $env:ProgramData 'AIPetsHub\\SystemHelper'",
    'if (Get-Service $svc -ErrorAction SilentlyContinue) { sc.exe stop $svc | Out-Null; Start-Sleep -Seconds 2; sc.exe delete $svc | Out-Null }',
    'if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }',
    'exit 0',
  ].join('\n');
}

/** Runs a script elevated (one UAC prompt) and returns its exit code, or { declined }. */
async function runElevated(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = await runPowerShell([
    "$p = Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-EncodedCommand',",
    `'${encoded}'`,
    '; exit $p.ExitCode',
  ].join(''), INSTALL_TIMEOUT_MS);
  if (result.error && /cancel|取消/iu.test(result.stderr)) return { declined: true };
  return { code: typeof result.error?.code === 'number' ? result.error.code : result.error ? -1 : 0 };
}

function createSystemHelperService({ log } = {}) {
  async function serviceState() {
    const result = await runPowerShell(`$s = Get-Service '${SERVICE}' -ErrorAction SilentlyContinue; if ($s) { $s.Status.ToString() } else { 'missing' }`, 15_000);
    return result.stdout.trim() || 'missing';
  }

  async function status() {
    if (process.platform !== 'win32') return { installed: false, ok: false, reason: 'not-windows' };
    const reply = await ask({ op: 'status' }, 8000);
    if (reply.ok) return { hasPassword: Boolean(reply.hasPassword), installed: true, locked: Boolean(reply.locked), ok: true, running: true, version: reply.version };
    const state = await serviceState();
    return { installed: state !== 'missing', ok: true, reason: reply.reason, running: false, state };
  }

  async function install() {
    if (process.platform !== 'win32') return { error: '只有 Windows 能装系统助手。', ok: false };
    const sidResult = await runPowerShell('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value', 15_000);
    const userSid = sidResult.stdout.trim();
    if (!/^S-1-[0-9-]+$/u.test(userSid)) return { error: '读取当前 Windows 账号失败。', ok: false };
    // The source sits inside the app package (asar), which PowerShell cannot read: copy it out first.
    const temp = path.join(os.tmpdir(), `ai-pets-hub-system-helper-${process.pid}.cs`);
    fs.writeFileSync(temp, fs.readFileSync(SOURCE, 'utf8'), 'utf8');
    try {
      const outcome = await runElevated(installScript(temp, userSid));
      if (outcome.declined) return { declined: true, error: '你在 Windows 弹窗里选了“否”，没有安装。', ok: false };
      log?.('system helper install finished', { code: outcome.code });
      if (outcome.code === 11) return { error: '这台电脑没有找到 .NET Framework 4 的编译器，装不了。', ok: false };
      if (outcome.code === 10) return { error: '编译系统助手失败（可能被杀毒软件拦了）。', ok: false };
      if (outcome.code !== 0) return { error: `安装失败（${outcome.code}）。`, ok: false };
      for (let tries = 0; tries < 10; tries += 1) {
        const current = await status();
        if (current.running) return { ...current, ok: true };
        await new Promise((resolve) => { setTimeout(resolve, 500); });
      }
      return { error: '装好了，但服务没有启动起来。', ok: false };
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  async function uninstall() {
    if (process.platform !== 'win32') return { ok: true };
    const outcome = await runElevated(uninstallScript());
    if (outcome.declined) return { declined: true, error: '你在 Windows 弹窗里选了“否”，没有卸载。', ok: false };
    log?.('system helper removed', { code: outcome.code });
    return outcome.code === 0 ? { ok: true } : { error: `卸载失败（${outcome.code}）。`, ok: false };
  }

  async function setPassword(password) {
    const value = typeof password === 'string' ? password : '';
    if (!value || value.length > 256) return { error: '密码不能为空。', ok: false };
    const reply = await ask({ op: 'set-password', password: value }, 10_000);
    log?.('system helper password saved', { ok: Boolean(reply.ok) });
    return reply.ok ? { ok: true } : { error: reply.reason === 'not-running' ? '系统助手没有在运行，先安装。' : '保存失败。', ok: false };
  }

  async function clearPassword() {
    const reply = await ask({ op: 'clear-password' }, 10_000);
    log?.('system helper password cleared', { ok: Boolean(reply.ok) });
    return reply.ok ? { ok: true } : { error: '清除失败。', ok: false };
  }

  async function unlock() {
    const reply = await ask({ op: 'unlock' });
    log?.('system helper unlock', { ok: Boolean(reply.ok), reason: reply.reason });
    return { ok: Boolean(reply.ok), reason: reply.reason ?? (reply.ok ? 'unlocked' : 'failed') };
  }

  return { clearPassword, install, setPassword, status, uninstall, unlock };
}

/**
 * IPC. desktop-pet:system-helper-password is registered without the logging wrapper on purpose:
 * the logged handler writes its arguments to the runtime log, and this one carries the password.
 */
function registerSystemHelperIpc({ ipcMain, registerLoggedHandle, runtimeLogger, service }) {
  registerLoggedHandle(ipcMain, runtimeLogger, 'desktop-pet:system-helper', async (_event, payload) => {
    const op = payload?.op;
    if (op === 'status') return service.status();
    if (op === 'install') return service.install();
    if (op === 'uninstall') return service.uninstall();
    if (op === 'clear-password') return service.clearPassword();
    if (op === 'unlock') return service.unlock();
    return { error: 'unknown op', ok: false };
  });
  ipcMain.handle('desktop-pet:system-helper-password', async (_event, payload) => service.setPassword(payload?.password));
}

module.exports = { createSystemHelperService, installScript, registerSystemHelperIpc };
