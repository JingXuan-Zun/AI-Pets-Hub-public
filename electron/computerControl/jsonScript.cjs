const { execFileAsync } = require('../appLauncher/processBridge.cjs');
const { decodePowerShellOutput } = require('../appLauncher/powerShellOutput.cjs');
const { createPowerShellExecutor } = require('../appLauncher/powerShellExecutor.cjs');

/** Runs a script that prints one JSON value (on the warm worker when the app has one). */
function createJsonScriptRunner(runScript) {
  const run = runScript ?? createPowerShellExecutor({ execFileAsync }).runPowerShellScript;
  return async (script, timeoutMs = 8000) => JSON.parse(String(await run(`$ErrorActionPreference = 'Stop'\n${script}`, timeoutMs)).trim());
}

/** In a PowerShell of its own: something that takes long must not hold one of the shared workers. */
async function spawnScript(script, timeoutMs, execFile = execFileAsync) {
  const text = `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n$ErrorActionPreference = 'Stop'\n${script}`;
  const encoded = Buffer.from(text, 'utf16le').toString('base64');
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
  // A command line holds about 32,000 characters.
  if (encoded.length > 30_000) throw new Error('This script is too long.');
  return decodePowerShellOutput(await execFile('powershell.exe', [...args, '-EncodedCommand', encoded], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs, windowsHide: true })).trim();
}

/** Test copies must not touch the user's computer; the same switch as shutdown. */
const isDryRun = () => process.env.DESKTOP_PET_POWER_DRY_RUN === '1';

const failure = (error) => ({ error: error instanceof Error ? error.message : String(error), ok: false });

module.exports = { createJsonScriptRunner, failure, isDryRun, spawnScript };
