const { execFile } = require('child_process');
const { createCommandPathGuard } = require('./commandPathGuard.cjs');
const { decodeOutput, describeExecError, judgeCommandEnd } = require('./commandOutput.cjs');
const { NEEDS_LOOK_CHECK, checkLookPipeline } = require('./lookPipeline.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_COMMAND_TIMEOUT_MS = 12000;
const MAX_COMMAND_TIMEOUT_MS = 30000;
const MAX_COMMAND_TEXT_LENGTH = 800;
const MAX_OUTPUT_CHARS = 12000;

const BLOCKED_COMMAND_PATTERNS = [
  /\b(?:remove-item|rm|del|erase|rd|rmdir)\b/iu,
  /\b(?:diskpart|bcdedit|cipher|takeown|icacls)\b/iu,
  /\b(?:shutdown|restart-computer|stop-computer|logoff)\b/iu,
  /\breg(?:istry)?\s+(?:delete|add|import|load|unload)\b/iu,
  /\b(?:taskkill|stop-process)\b/iu,
  /\b(?:sc|schtasks)\s+(?:delete|create|change)\b/iu,
  /\bnet\s+user\b/iu,
];

// `format` is dangerous only when it is the command being invoked. A URL
// query such as `https://wttr.in/Beijing?format=3` is read-only data and must
// not be rejected by the command safety gate.
const BLOCKED_FORMAT_COMMAND_PATTERN = /(?:^|[\s/&])format(?:\.com|\.exe)?(?:\s|$)/iu;

const BLOCKED_SHELL_OPERATOR_PATTERN = /(?:&&|\|\||[|<>;`])/u;

function compactOutput(value, maxLength = MAX_OUTPUT_CHARS) {
  const text = String(value || '').replace(/\0/g, '').trim();
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 80))}\n...[output truncated ${text.length - maxLength} chars]`;
}

function normalizeShell(value) {
  const normalizedValue = String(value || '').trim().toLowerCase();
  return normalizedValue === 'cmd' ? 'cmd' : 'powershell';
}

function normalizeTimeoutMs(value) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) {
    return DEFAULT_COMMAND_TIMEOUT_MS;
  }

  return Math.max(1000, Math.min(MAX_COMMAND_TIMEOUT_MS, Math.round(numberValue)));
}

function resolveCwd(rawCwd, app) {
  const configuredCwd = String(rawCwd || '').trim();
  const fallbackCwd = (() => {
    try {
      return app?.getPath?.('home') || os.homedir();
    } catch {
      return os.homedir();
    }
  })();

  if (!configuredCwd) {
    return fallbackCwd;
  }

  const resolvedCwd = path.resolve(configuredCwd);
  try {
    if (fs.statSync(resolvedCwd).isDirectory()) {
      return resolvedCwd;
    }
  } catch {
    // Fall through to fallback cwd.
  }

  return fallbackCwd;
}

function validateCommand(command, shell) {
  const normalizedCommand = String(command || '').trim();
  if (!normalizedCommand) {
    return {
      ok: false,
      reason: '没有写命令。',
    };
  }

  if (normalizedCommand.length > MAX_COMMAND_TEXT_LENGTH) {
    return {
      ok: false,
      reason: `不能用：命令太长（最多 ${MAX_COMMAND_TEXT_LENGTH} 个字）。下一步：拆成几条短的。`,
    };
  }

  if (/[\r\n]/u.test(normalizedCommand)) {
    return {
      ok: false,
      reason: '不能用：命令不能分多行。下一步：一条命令写成一行，几件事分几次运行。',
    };
  }

  // A | is allowed for look-ups only; lookPipeline.cjs checks every part of those.
  const pipeline = NEEDS_LOOK_CHECK.test(normalizedCommand) ? checkLookPipeline(normalizedCommand, shell) : null;
  if (pipeline && !pipeline.ok) return pipeline;
  if (!pipeline && BLOCKED_SHELL_OPERATOR_PATTERN.test(normalizedCommand)) {
    return {
      ok: false,
      reason: '不能用：一次只能运行一条，不能用分号、&&、重定向 > < 或反引号。下一步：分开写成几条，可以放在同一轮里；要存成文件用 files 的 write。',
    };
  }

  const blockedPattern = BLOCKED_COMMAND_PATTERNS.find((pattern) => pattern.test(normalizedCommand))
    || (BLOCKED_FORMAT_COMMAND_PATTERN.test(normalizedCommand) ? BLOCKED_FORMAT_COMMAND_PATTERN : null);
  if (blockedPattern) {
    return {
      ok: false,
      reason: '不能用：删除、关机、结束进程、改注册表这类命令不允许运行。下一步：删文件用 files（移到回收站），关窗口用 close_window，程序卡死用强制结束程序的工具，关机用关机的工具。',
    };
  }

  return {
    command: normalizedCommand,
    ok: true,
    parts: pipeline?.parts ?? [normalizedCommand],
  };
}

function buildExecFileInvocation(command, shellName) {
  if (shellName === 'cmd') {
    return {
      args: ['/d', '/s', '/c', command],
      file: 'cmd.exe',
    };
  }

  return {
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
    file: 'powershell.exe',
  };
}

function runExecFile({ args, cwd, file, onChild, timeoutMs }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = execFile(
      file,
      args,
      {
        cwd,
        encoding: 'buffer',
        maxBuffer: 1024 * 1024 * 4,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const execError = error && typeof error === 'object' ? error : null;
        resolve({
          durationMs: Date.now() - startedAt,
          error: describeExecError(execError ?? error, stderr),
          exitCode: Number.isFinite(Number(execError?.code)) ? Number(execError.code) : 0,
          signal: execError?.signal || null,
          stderr: compactOutput(decodeOutput(stderr)),
          stdout: compactOutput(decodeOutput(stdout)),
          // Node only sets `killed` when its own timeout ended the command; the message says nothing.
          timedOut: Boolean(execError?.killed) && Date.now() - startedAt >= timeoutMs,
        });
      },
    );
    onChild?.(child);
  });
}

function createControlledCommandService({ app, log, protectedRoots = [] } = {}) {
  const activeCommands = new Map();
  const pathGuard = createCommandPathGuard({ protectedRoots });

  async function runControlledCommand(request = {}) {
    const shellName = normalizeShell(request?.shell);
    const checked = validateCommand(request?.command ?? request?.script ?? request?.query, shellName);
    const timeoutMs = normalizeTimeoutMs(request?.timeoutMs);
    const cwd = resolveCwd(request?.cwd, app);
    // Each part of a pipeline by itself too: "C:\\…\\id_rsa|Select-Object" is not one path.
    const protectedReason = checked.ok
      ? [checked.command, ...checked.parts].map((part) => pathGuard.check(part, cwd)).find(Boolean) ?? null
      : null;
    const validation = protectedReason ? { ok: false, reason: protectedReason } : checked;
    const requestId = String(request?.requestId || '').trim();

    if (!validation.ok) {
      return {
        ok: false,
        blocked: true,
        command: String(request?.command ?? request?.script ?? request?.query ?? '').trim(),
        cwd,
        error: validation.reason,
        shell: shellName,
      };
    }

    const invocation = buildExecFileInvocation(validation.command, shellName);
    log?.('controlled command started', {
      command: validation.command.slice(0, 120),
      cwd,
      shell: shellName,
    });

    const result = await runExecFile({
      ...invocation,
      cwd,
      onChild: (child) => {
        if (requestId) {
          activeCommands.set(requestId, child);
        }
      },
      timeoutMs,
    }).finally(() => {
      if (requestId) {
        activeCommands.delete(requestId);
      }
    });
    Object.assign(result, judgeCommandEnd(validation.command, result, timeoutMs));
    const ok = !result.error && result.exitCode === 0 && !result.timedOut;
    log?.('controlled command completed', {
      exitCode: result.exitCode,
      ok,
      shell: shellName,
      timedOut: result.timedOut,
    });

    return {
      ...result,
      blocked: false,
      command: validation.command,
      cwd,
      ok,
      shell: shellName,
      timeoutMs,
    };
  }

  function cancelControlledCommand(request = {}) {
    const requestId = String(request?.requestId || '').trim();
    if (!requestId) {
      return {
        cancelled: false,
        error: 'requestId is required.',
        ok: false,
      };
    }

    const child = activeCommands.get(requestId);
    if (!child || child.killed) {
      return {
        cancelled: false,
        error: 'No active controlled command matched the requestId.',
        ok: false,
        requestId,
      };
    }

    try {
      const cancelled = child.kill();
      activeCommands.delete(requestId);
      log?.('controlled command cancelled', { cancelled, requestId });
      return {
        cancelled,
        ok: cancelled,
        requestId,
      };
    } catch (error) {
      return {
        cancelled: false,
        error: error instanceof Error ? error.message : String(error),
        ok: false,
        requestId,
      };
    }
  }

  return {
    cancelControlledCommand,
    runControlledCommand,
  };
}

module.exports = {
  createControlledCommandService,
  validateCommand,
};
