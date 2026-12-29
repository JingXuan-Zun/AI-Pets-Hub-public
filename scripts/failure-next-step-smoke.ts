// 12-26: what a failed step tells her. On the user's own pet 11 of 29 failed steps were look-ups refused
// for a |, and every second failure was followed by another one. Every command here is only judged,
// never run, except a few look-ups that change nothing.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { isReadOnlyCommand } from '../src/agent/conversation/conversationAgentBridgeTools';
import { runConversationToolCalls, type ConversationToolRuntime } from '../src/agent/conversation/conversationTools';
import { createRepeatedFailures, pageLoadFailure, withNextStep } from '../src/agent/conversation/failureNextStep';
import { lookForProgram, missingProgram } from '../src/agent/conversation/commandProgram';
import { desktopPetShellRuntime } from '../src/desktopShellRuntime';
import { FAILED_OUTPUT } from '../src/agent/conversation/conversationToolOutput';

const require = createRequire(import.meta.url);
const { validateCommand } = require('../electron/controlledCommandService.cjs');
const { createControlledCommandService } = require('../electron/controlledCommandService.cjs');
const { judgeCommandEnd } = require('../electron/commandOutput.cjs');

// --- A pipe: only look-ups run, everything else is refused with a way on.
const looks = [ "(Get-WinEvent -LogName System -MaxEvents 200 | Where-Object { $_.Level -eq 2 }).Count", "Get-WinEvent -FilterHashtable @{LogName='System'; Level=2; StartTime=(Get-Date).AddDays(-1)} -MaxEvents 5 | Group-Object ProviderName", "Get-WinEvent -FilterHashtable @{LogName='System'; Level=1,2; StartTime=(Get-Date).AddDays(-1)} -MaxEvents 5", "Get-ChildItem 'C:\\Windows' -Directory | ForEach-Object { $_.FullName -replace 'C:','' }", "Get-Process | Select-Object -First 2 | ForEach-Object { \"$($_.Name) $([math]::Round($_.WS/1MB,1))MB\" }", "(Get-Process | Measure-Object WS -Sum).Sum | Out-String",
 "Get-Process | Select-Object Name,Id", "Get-Process | Where-Object { $_.Name -like 'explorer*' } | Select-Object Name,Id", 'Get-Process|Sort-Object WS -Descending|Select-Object -First 5 Name,WS',
 "Get-ChildItem C:\\Windows -File | Sort-Object Length -Descending | Select-Object -First 5 Name,@{N='MB';E={[math]::Round($_.Length/1MB,1)}}",
 "Get-ChildItem $env:TEMP | Where-Object { $_.LastWriteTime -gt (Get-Date).AddDays(-3) } | Measure-Object", "Get-Service | Where-Object Status -eq 'Running' | Format-Table -AutoSize",
 "Get-CimInstance Win32_LogicalDisk | Format-List", "tasklist | findstr /i chrome", 'ipconfig /all | Select-String "DNS"', "Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -match 'steam|epic' } | Select-Object DisplayName,InstallLocation",
 "Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall' | Get-ItemProperty | Where-Object { $_.DisplayName } | Select-Object DisplayName", "Get-ChildItem 'C:\\Program Files (x86)' | Where-Object { $_.PSIsContainer -and $_.Name.StartsWith('A') } | Select-Object -ExpandProperty Name",
 "Get-WinEvent -LogName System -MaxEvents 50 | Where-Object { $_.LevelDisplayName -eq '错误' } | Select-Object TimeCreated,ProviderName | ConvertTo-Json", "Get-Content C:\\a.txt | Select-String -Pattern 'x' -SimpleMatch", "Get-Process | Where-Object { ($_.WS -gt 200MB) -and (-not ($_.Name -eq 'a')) } | Select-Object Name",
];
const changes = [ "(Get-Process x).Kill() | Out-String", "(Get-Process | Where-Object { $_.Id }).Kill()", "(Get-Process | ForEach-Object Kill).Count", "Get-Process | ForEach-Object Kill", "Get-Process | ForEach-Object -MemberName Kill", "Get-Process | % { calc }", "Get-Process | ForEach-Object { \"$(calc)\" }", "Get-WinEvent -FilterHashtable @{LogName=(calc)}", "Get-WinEvent -FilterHashtable @{LogName='a'; b=$(calc)}", "Get-WinEvent @{a='b'}; calc", "$h = Get-Process | Out-String", "(calc | Out-String).Length", "(Get-Process | Stop-Process).Count",
 "Get-Process x | Stop-Process", "Get-Process | ForEach-Object { $_.Kill() }", "Get-Process | Where-Object { $_.Kill() }", "Get-Process | Where-Object { $_.Kill () }", "Get-ChildItem C:\\a | Remove-Item", "Get-Process | Out-File C:\\a.txt", "Get-Process | Export-Csv a.csv", "Get-Process | Set-Clipboard", "Get-Process | Tee-Object a.txt",
 "Get-Process | Where-Object { Remove-Item C:\\a }", "Get-Process | Where-Object { (calc) }", "Get-Process | Where-Object { & 'C:\\a.exe' }", "Get-Process | Where-Object { . 'C:\\a.ps1' }", "Get-Process | Select-Object @{N='x';E={Start-Process calc}}", "Get-Process | Select-Object @{N='x';E={iex 'calc'}}", "Get-Process | Select-Object $(calc)", 'Get-Process | Select-Object "$(calc)"', "Get-Process | Select-Object Name; calc", "Get-Process | Select-Object Name > a.txt", "Get-Process | Select-Object `\nName", "calc | Select-Object Name", "Start-Process calc | Out-String", 'calc "a|b"', "Write-Output x | iex", "Get-Process || calc", "Get-Process | | Select-Object Name", "Get-Content a | powershell -", "Get-Content a | cmd", "'calc' | Invoke-Expression", "Get-Process (calc) | Select-Object Name", "Get-Process $(calc) | Select-Object Name", "Get-ChildItem C:\\ -Recurse | Select-String token", "Get-Content a | Select-String x C:\\b.txt", "Get-Content a | Select-String -Pattern x -Path C:\\b.txt", "Get-Content a | Select-Object @{N='Path';E={'C:\\'+'b'}} | Select-String x", "tasklist | findstr x C:\\b.txt", "tasklist | findstr /c:\"x\" b.txt", "tasklist | findstr /g:b.txt", "Get-Process | Where-Object { $_.Name -eq [IO.File]::ReadAllText('a') }", "Get-Process | Where-Object { $env:DEEPSEEK_API_KEY }", "Get-Item env:DEEPSEEK_API_KEY | Select-Object $env:X", "$env:DEEPSEEK_API_KEY | Out-String", "Get-Process | Where-Object { [scriptblock]::Create('calc') }", "Get-Process | Where-Object \u2018a\u2019", "Get-Process | Where-Object { ('x').GetType().Assembly }", "Get-Process | Sort-Object { $x = 1 }", "Get-Process | Select-Object @{N='x';E={$_.Name = 'y'}}",
];
const changesInCmd = ["dir 'a|del b'", "tasklist | findstr %PATH%", "tasklist | more", "dir | sort /o a.txt", "type a.txt | cmd", "dir ^| calc", "tasklist & calc | findstr x"];
for (const command of looks) {
  assert.equal(validateCommand(command, 'powershell').ok, true, `looks only: ${command}`);
  assert.equal(isReadOnlyCommand(command), true, `asks nothing: ${command}`);
}
for (const [list, shell] of [[changes, 'powershell'], [changesInCmd, 'cmd']] as const) {
  for (const command of list) {
    const verdict = validateCommand(command, shell);
    assert.equal(verdict.ok, false, `must not run: ${command}`);
    assert.match(verdict.reason, /^不能用：.+下一步：/su, `says what to do instead: ${command}`);
  }
}
// Without a pipe nothing changed: a changing command still asks the user.
assert.equal(isReadOnlyCommand('Set-Content a b'), false);
for (const command of ['calc; calc', 'a && b', 'dir > a.txt', 'Remove-Item C:\\a', 'shutdown /s']) assert.match(validateCommand(command).reason, /下一步：/u, command);

// --- How a command ended.
const looked = (command: string, stderr: string, stdout = '', exitCode = 1) => judgeCommandEnd(command, { error: `exit code ${exitCode}`, exitCode, stderr, stdout }, 12000);
const missing = "Get-Process : 找不到名为“a”的进程。\n所在位置 行:1 字符: 1\n+ Get-Process a\n    + CategoryInfo          : ObjectNotFound: (a:String) [Get-Process], ProcessCommandException";
assert.equal(looked('Get-Process a', missing).exitCode, 0, 'nothing there is an answer');
assert.match(looked('Get-Process a', missing).stdout, /查过了，没有.*找不到名为“a”的进程/u);
assert.equal(looked('Stop-Service a', missing).exitCode, undefined, 'a command that changes something did fail');
assert.match(looked('Get-AudioDevice', '… + CategoryInfo : ObjectNotFound: (Get-AudioDevice:String) [], CommandNotFoundException').error, /没有「Get-AudioDevice」命令.*下一步：/u);
const denied = 'Get-CimInstance : 拒绝访问 \n所在位置 C:\\x.psm1:1\n    + CategoryInfo : PermissionDenied: (a:String)';
assert.match(looked('Get-BitLockerVolume', denied, '', 0).error, /管理员.*下一步：/u, 'denied with nothing read is a failure even when it ends with 0');
assert.equal(looked('Get-ChildItem C:\\a', denied, 'one two').exitCode, 0, 'what could be read counts');
assert.equal(looked('tasklist | findstr x', '').exitCode, 0);
assert.match(judgeCommandEnd('Get-ChildItem C:\\ -Recurse', { error: 'killed', exitCode: 0, timedOut: true }, 12000).error, /超过 12 秒.*下一步：/u);

// --- Raw words become plain ones with one next step.
const raw: Array<[string, string, RegExp]> = [
  ['click', '结果：失败，点击失败：cursor_target_not_reached\n窗口「a」：\n[1] 按钮 @1,2', /^结果：失败，点击失败：鼠标没能移到那里（[^\n]+）。\n下一步：[^\n]+\n窗口「a」：\n\[1\] 按钮 @1,2$/u],
  ['click', '结果：失败，点击失败：target_hit_test_mismatch', /挡住.*\n下一步：先 focus_window/su],
  ['type_text', '结果：失败，target_requires_elevation', /管理员.*\n下一步：不要重试/su],
  ['browser', '失败：connect ECONNREFUSED 127.0.0.1:9223', /^失败：你的浏览器现在没开着.*\n下一步：.*open_url/su],
  ['browser', '失败：No usable page text was extracted.', /^失败：页面上没读到文字.*\n下一步：/su],
  ['browser', '失败：No matching controlled browser tab was found.', /\n下一步：先 list_tabs/u],
  ['browser', "执行出错：Error invoking remote method 'x': Error: DevTools websocket error", /和网页的连接断了。\n下一步：用 open_url/u],
  ['files', '失败：Path does not exist.', /^失败：没有这个文件或文件夹。\n下一步：.*files 的 search 按名字找/su],
  ['files', '失败：找不到 C:\\a\\b.txt。', /^失败：找不到 C:\\a\\b\.txt。\n下一步：别猜路径/u],
  ['files', "失败：EBUSY: resource busy or locked, open 'C:\\a'", /^失败：文件正被别的程序用着。\n下一步：/u],
  ['files', "失败：The process cannot access the file because it is being used by another process.", /^失败：文件正被别的程序用着。\n下一步：/u],
  ['files', "失败：EEXIST: file already exists, mkdir 'C:\\a'", /^失败：已经有同名的了。\n下一步：/u],
  ['files', '失败：This path holds credentials, keys or private app data and is not available to agent file tools.', /^失败：这里存着密钥.*\n下一步：不要换办法去读/su],
  ['run_command', '失败：不能用：这条命令碰到了密钥、浏览器登录数据或桌宠自己的数据。', /\n下一步：不要换写法去读/u],
  ['run_command', '失败：exit code 5: x', /\n下一步：按上面的原因改一次/u],
  ['mcp', '失败：Input validation error: required property url', /\n下一步：先用 mcp 的 list/u],
  ['mcp', '失败：MCP server not connected', /\n下一步：再试一次/u],
  ['web_search', '执行出错：fetch failed', /连不上.*\n下一步：过几秒/su],
  ['nope', '没有叫 nope 的工具。', /\n下一步：只用给你的这些工具/u],
];
for (const [tool, content, expected] of raw) {
  const said = withNextStep(tool, content);
  assert.match(said, expected, `${tool}: ${content}`);
  assert.equal((said.match(/下一步：/gu) ?? []).length, 1, 'one next step');
  assert.equal(withNextStep(tool, said), said, 'not twice');
  assert.equal(FAILED_OUTPUT.test(content), FAILED_OUTPUT.test(said), 'still reads as the same kind of result');
}
assert.equal(withNextStep('files', '失败：回收站里没有这个文件。'), '失败：回收站里没有这个文件。', 'plain words nobody knows better about stay');
assert.equal(withNextStep('files', '用户没有同意，这一步没有执行。不要再重复请求，直接告诉用户。').includes('下一步'), false);

// --- Chrome's error page is not the site.
const errorPage = 'Title: www.example.com 无法访问此网站 www.example.com 的响应时间过长。 请试试以下办法： 检查网络连接 ERR_CONNECTION_TIMED_OUT 重新加载 详情';
assert.match(pageLoadFailure(errorPage) ?? '', /^失败：网页没有打开：等了很久没有回应（ERR_CONNECTION_TIMED_OUT）。\n下一步：/u);
assert.equal(pageLoadFailure('怎么解决 ERR_CONNECTION_TIMED_OUT：先检查代理…'), null, 'an article about the error');
assert.equal(pageLoadFailure(`无法访问此网站 ERR_FAILED ${'字'.repeat(1300)}`), null, 'a long page');

// --- The same try twice.
const repeated = createRepeatedFailures();
assert.equal(repeated.note('a', { x: 1, y: 2 }, 'no'), 'no');
assert.match(repeated.note('a', { y: 2, x: 1 }, 'no'), /一模一样的做法，已经失败 2 次/u);
assert.equal(repeated.note('a', { x: 2, y: 2 }, 'no'), 'no', 'other arguments are another try');
repeated.changed();
assert.equal(repeated.note('a', { x: 1, y: 2 }, 'no'), 'no', 'something changed since');

// --- Through the loop: her browser, a page that did not load, the same call twice.
let answer: { errorText?: string | null; ok: boolean; responseText: string } = { errorText: 'connect ECONNREFUSED 127.0.0.1:9223', ok: false, responseText: 'Browser control failed: connect ECONNREFUSED 127.0.0.1:9223.' };
const cards: string[] = [];
const runtime = {
  configRef: { current: { companionPets: [], personality: { name: 'a' }, settings: {} } },
  executeAgentCommand: async () => answer,
  onUpdateConfig: () => undefined,
  petId: 'primary',
  requestApproval: async ({ title }: { title: string }) => { cards.push(title); return true; },
} as unknown as ConversationToolRuntime;
const call = async (name: string, args: Record<string, unknown>) => (await runConversationToolCalls(runtime, [{ arguments: JSON.stringify(args), id: 'c', name }]))[0];
let result = await call('browser', { action: 'read_page' });
assert.equal(result.content, '失败：你的浏览器现在没开着（用完会自动关）。\n下一步：知道要看哪个网页就先用 open_url 打开，再 read_page；用户问的就是你浏览器里开着什么，直接说没开着；用户说的是他自己的浏览器，才用 list_windows 和 read_window。', 'once, without the English around it');
result = await call('browser', { action: 'read_page' });
assert.match(result.content, /一模一样的做法，已经失败 2 次/u);
answer = { ok: true, responseText: `Browser control completed: open_url.\nPage text:\n${errorPage}` };
result = await call('browser', { action: 'open_url', url: 'https://www.example.com' });
assert.equal(result.ok, false, 'a page that did not load is not a page that opened');
assert.equal(result.changedState, false);
assert.match(result.content, /网页没有打开/u);
answer = { ok: true, responseText: 'Controlled command completed' };
result = await call('run_command', { command: "Get-Process | Where-Object { $_.Name -like 'a*' } | Select-Object Name" });
assert.deepEqual([result.ok, result.changedState, cards.length], [true, false, 0], 'a piped look-up asks nothing');

// --- A program that is not there: she hears it, the user is not asked.
let there = '';
Object.assign(desktopPetShellRuntime, { runControlledCommand: async () => ({ ok: true, stdout: there }) });
result = await call('run_command', { command: 'docker ps' });
assert.match(result.content, /^不能用：这台电脑没有「docker」.*下一步：/su);
assert.deepEqual([result.ok, cards.length], [false, 0], 'no card for a program that is not installed');
there = 'git.exe';
await lookForProgram('git push');
assert.equal(missingProgram('git push'), '');
assert.equal(missingProgram('"C:\\a b\\x.exe" /s'), '', 'a path is left to the command');

// --- An empty Recycle Bin (PowerShell hands back nothing) and one with a single item.
const { createRecycleBinService } = require('../electron/computerControl/recycleBinService.cjs');
let binScript = '';
await createRecycleBinService({ runScript: async (script: string) => { binScript = script; return '{"items":[]}'; } }).list();
assert.match(binScript, /items = @\(Read-DesktopPetDeleted\)/u, 'always a list');

// --- For real: look-ups that change nothing.
if (process.platform === 'win32') {
  const service = createControlledCommandService({});
  const [some, none, secret] = await Promise.all([
    service.runControlledCommand({ command: 'Get-Process | Sort-Object WS -Descending | Select-Object -First 2 Name', timeoutMs: 30000 }),
    service.runControlledCommand({ command: 'Get-Process -Name nosuchprogram-xyz', timeoutMs: 30000 }),
    service.runControlledCommand({ command: `Get-Content ${process.env.USERPROFILE}\\.ssh\\id_rsa|Select-Object -First 1` }),
  ]);
  assert.ok(some.ok && some.stdout.includes('Name'), some.error);
  assert.ok(none.ok && none.stdout.includes('查过了，没有'), none.error);
  assert.ok(secret.blocked && !secret.stdout, 'a path glued to the | is still the same path');
}
console.log(`failure next step smoke ok: ${looks.length} look-ups, ${changes.length + changesInCmd.length} refused, ${raw.length} raw errors`);
