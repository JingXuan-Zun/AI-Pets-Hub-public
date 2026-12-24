// 12-24 (user): "打开我常用的浏览器" opened HER browser, then eight commands in a row asked for permission
// while she tried to find out which browser the user has.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isReadOnlyCommand } from '../src/agent/conversation/conversationAgentBridgeTools';
import { asksForUsersBrowser } from '../src/agent/conversation/conversationRequestHints';

const require = createRequire(import.meta.url);
const { isBrowserCategoryQuery } = require('../electron/appLauncher/appSearchMatching.cjs');
const { createLocalAppLauncher } = require('../electron/appLauncher/localAppLauncher.cjs');
const { createFocusExistingAppWindowScript } = require('../electron/appLauncher/focusExistingAppWindowScript.cjs');

for (const text of ['打开我常用的浏览器', '帮我打开我平时用的浏览器', '打开我的浏览器', '打开默认浏览器', '打开浏览器', '帮我打开一下浏览器吧。']) assert.equal(asksForUsersBrowser(text), true, text);
for (const text of ['用你的浏览器查一下天气', '打开你自己的浏览器', '打开浏览器查一下明天的天气', '把浏览器关了', '今天天气怎么样', '']) assert.equal(asksForUsersBrowser(text), false, text);

for (const query of ['浏览器', '常用的浏览器', '我常用的浏览器', '我平时用的浏览器', '默认浏览器', '用户的默认浏览器', '电脑上的浏览器', 'browser']) assert.equal(isBrowserCategoryQuery(query), true, query);
for (const query of ['QQ浏览器', '360浏览器', '谷歌浏览器', '火狐浏览器', '微信']) assert.equal(isBrowserCategoryQuery(query), false, query);

// The browser Windows opens links with, not whichever comes first by name.
const opened: string[] = [];
const launcher = (found: unknown) => createLocalAppLauncher({
  createLaunchVerification: async () => ({ ok: true }),
  focusExistingAppWindow: async () => ({ ok: false }),
  getDefaultAppForUri: async () => found,
  launchPackagedApp: async () => '',
  logMessage: () => {},
  searchLocalApps: async (query: string) => [{ name: `first ${query}`, path: 'C:\\first.exe', type: 'exe' }],
  searchRememberedApps: () => [],
  shellApi: { openPath: async (file: string) => { opened.push(file); return ''; } },
});
const chrome = { appName: 'Google Chrome', executablePath: process.execPath, ok: true };
await launcher(chrome).launchLocalApp({ query: '常用的浏览器' });
assert.equal(opened.at(-1), process.execPath);
await launcher({ ok: false }).launchLocalApp({ query: '浏览器' });
assert.equal(opened.at(-1), 'C:\\first.exe', 'default not readable: as before');
opened.length = 0;
await launcher(chrome).launchLocalApp({ query: 'QQ浏览器' });
assert.deepEqual(opened, ['C:\\first.exe'], 'a named browser is that browser');

// Her own browser window never stands in for the user's.
const script = createFocusExistingAppWindowScript({ focusCandidates: { processNames: ['chrome'], titleQueries: ['Google Chrome'] }, hasHwnd: false, hasPid: false });
assert.match(script, /CommandLine\)\.Contains\('browser-search-profile'\)/u);
assert.match(script, /-not \(\$handleMatch -or \$pidMatch\) -and \(\$herBrowserPids -contains/u);

// The very commands that asked that evening are look-ups.
for (const command of [
  'reg query "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice"',
  'Get-ChildItem "C:\\Program Files","C:\\Program Files (x86)" -Directory -Name -ErrorAction SilentlyContinue',
  "Get-ChildItem 'C:\\Program Files (x86)\\Microsoft' -Name",
  'Get-ChildItem "$env:LOCALAPPDATA\\Google" -Name',
  'echo $env:LOCALAPPDATA', '$env:TEMP',
  '(Get-CimInstance Win32_Process -Filter "ProcessId=35272").CommandLine',
]) assert.equal(isReadOnlyCommand(command), true, command);
// Anything that could do more, or show a key, still asks.
for (const command of [
  'reg add HKCU\\Software\\X', 'reg query $(calc)', 'echo $env:DEEPSEEK_API_KEY', 'echo %DEEPSEEK_API_KEY%', '$env:TEMP = "x"', '$env:PATHX',
  'Get-ChildItem "$(calc)"', 'Get-ChildItem (calc)', 'dir & calc', "dir 'a & calc'", 'Get-ChildItem \'x"\' (calc) \'"\'', 'Get-ChildItem \u201Ca\u201D (calc) "b"',
  'Get-ChildItem "a`" (calc) "b"', 'Get-Content a -OutFile b', '(New-Object -ComObject WScript.Shell).SendKeys([char]173)', '& "C:\\a (x86)\\b.exe"',
]) assert.equal(isReadOnlyCommand(command), false, command);

const bridge = readFileSync('src/agent/conversation/conversationAgentBridgeTools.ts', 'utf8');
assert.match(bridge, /asksForUsersBrowser\(request\)/u, 'her browser refuses when the user asked for their own');
console.log('usual browser smoke ok');
