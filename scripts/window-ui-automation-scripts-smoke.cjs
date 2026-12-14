// 12-09: the UI Automation "press it directly" script never worked: a PowerShell syntax error
// ([Math]::Max($score, Get-… ) needs the call in parentheses) and pattern names that never matched
// ("InvokePatternIdentifiers.Pattern" vs '...InvokePattern$'), so every control looked focus-only.
// Parse both generated scripts with PowerShell's own parser and check the pattern matching.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInvokeWindowUiScript } = require('../electron/appLauncher/invokeWindowUiScript.cjs');
const { createInspectWindowUiScript } = require('../electron/appLauncher/inspectWindowUiScript.cjs');

if (process.platform !== 'win32') {
  console.log('window ui automation scripts smoke skipped (not Windows)');
  process.exit(0);
}

const payloadBase64 = Buffer.from(JSON.stringify({ hwnd: 0, limit: 1, maxDepth: 1, query: '', strictPoint: true, targetText: 'x', uiAction: 'auto', x: 1, y: 1 }), 'utf8').toString('base64');
const scripts = { inspect: createInspectWindowUiScript({ payloadBase64 }), invoke: createInvokeWindowUiScript({ payloadBase64 }) };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uia-parse-'));
try {
  for (const [name, script] of Object.entries(scripts)) {
    const file = path.join(dir, `${name}.ps1`);
    fs.writeFileSync(file, `﻿${script}`, 'utf8');
    const check = `$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file.replace(/'/gu, "''")}', [ref]$null, [ref]$errors); if ($errors.Count) { $errors | ForEach-Object { $_.Message + ' @' + $_.Extent.StartLineNumber } ; exit 1 } else { 'ok' }`;
    let output = '';
    try {
      output = execFileSync('powershell.exe', ['-NoProfile', '-Command', check], { encoding: 'utf8' }).trim();
    } catch (error) {
      assert.fail(`${name} script does not parse: ${String(error.stdout ?? error.message).slice(0, 400)}`);
    }
    assert.equal(output, 'ok', `${name} script parses`);
  }
  // Pattern names as Windows reports them.
  const match = `$r = @(); foreach ($n in @('InvokePatternIdentifiers.Pattern','ValuePatternIdentifiers.Pattern','RangeValuePatternIdentifiers.Pattern','TogglePatternIdentifiers.Pattern')) { switch -Regex ($n) { '(^|[^A-Za-z])InvokePattern(Identifiers\\.Pattern)?$' { $r += 'invoke' } '(^|[^A-Za-z])ValuePattern(Identifiers\\.Pattern)?$' { $r += 'value' } '(^|[^A-Za-z])TogglePattern(Identifiers\\.Pattern)?$' { $r += 'toggle' } } }; $r -join ','`;
  assert.equal(execFileSync('powershell.exe', ['-NoProfile', '-Command', match], { encoding: 'utf8' }).trim(), 'invoke,value,toggle', 'RangeValuePattern is not ValuePattern');
  const source = fs.readFileSync('electron/appLauncher/windowUiInvokeMatchingScript.cjs', 'utf8');
  assert.match(source, /'\(\^\|\[\^A-Za-z\]\)InvokePattern\(Identifiers\\\.Pattern\)\?\$'/u);
} finally {
  fs.rmSync(dir, { force: true, recursive: true });
}
console.log('window ui automation scripts smoke passed');
