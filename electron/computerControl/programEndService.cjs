const path = require('path');
const { resolveWindowQueryAliases } = require('../appLauncher/windowsAppChineseAliases.cjs');
const { createJsonScriptRunner, failure, isDryRun } = require('./jsonScript.cjs');
const { INSPECT, endScript } = require('./programInspection.cjs');

// Ending a program that is stuck (12-24). Two steps: `find` says exactly which program the words
// mean (the card shows that, not her guess), `end` ends what was found and nothing else. Never
// Windows' own parts and never the app itself. Not a process tree: programs started from another
// one live on (ending a tree once took the user's games along).

const WINDOWS_PARTS = new Set(('system,registry,memory compression,smss,csrss,wininit,winlogon,services,lsass,lsaiso,svchost,dwm,explorer,sihost,fontdrvhost,ctfmon,conhost,taskhostw,'
  + 'runtimebroker,searchhost,startmenuexperiencehost,shellexperiencehost,shellhost,textinputhost,applicationframehost,systemsettings,securityhealthservice,securityhealthsystray,msmpeng,audiodg,spoolsv,'
  + 'logonui,lockapp,userinit,wudfhost,wmiprvse,petsystemhelper').split(','));
const TICKET_MS = 15 * 60_000;

const plain = (text) => String(text ?? '').replace(/\.exe$/iu, '').replace(/[\s\-_.]+/gu, '').toLowerCase();
/** "卡死的那个微信程序" → "微信"; only "卡死的程序" leaves nothing: whatever is stuck. */
const queryOf = (text) => plain(String(text ?? '').replace(/卡死|卡住|没反应|没响应|未响应|无响应|了|的|那个|这个|程序|软件|应用|进程|窗口/gu, ''));

function isProtected(process, ownPaths) {
  if (WINDOWS_PARTS.has(process.name.replace(/\.exe$/iu, '').toLowerCase())) return true;
  const file = process.path.toLowerCase();
  // No path: Windows does not let us look, so it is not ours to end.
  return !file || ownPaths.some((own) => own && (file === own.toLowerCase() || file.startsWith(`${own.toLowerCase()}${path.sep}`)));
}

/** These processes and the ones of the same program they started. */
function withHelpers(owners, processes) {
  const found = new Map(owners.map((process) => [process.pid, process]));
  for (let grown = true; grown;) {
    grown = false;
    for (const process of processes) {
      if (found.has(process.pid) || !found.has(process.parent) || process.path !== owners[0].path) continue;
      found.set(process.pid, process);
      grown = true;
    }
  }
  return [...found.values()];
}

function describe(owners, processes, windows) {
  const all = withHelpers(owners, processes);
  const own = windows.filter((window) => owners.some((process) => process.pid === window.pid));
  return {
    file: owners[0].name,
    hung: own.some((window) => window.hung),
    label: owners[0].description || owners[0].name.replace(/\.exe$/iu, ''),
    mb: all.reduce((sum, process) => sum + process.mb, 0),
    processes: all.map(({ pid, startedAt }) => ({ pid, startedAt })),
    windows: own.map((window) => window.title),
  };
}

const byProgram = (processes) => [...processes.reduce((groups, process) => groups.set(process.path.toLowerCase(), [...(groups.get(process.path.toLowerCase()) ?? []), process]), new Map()).values()];

/** What the words mean: programs that can be ended, or that it is a part of Windows / the app. */
function findPrograms({ processes, windows }, words, ownPaths = []) {
  // As said, and without the words around the name (a name may contain them: “我的世界”).
  const wanted = queryOf(words) ? [...new Set([plain(words), queryOf(words), ...resolveWindowQueryAliases(queryOf(words)).map(plain)])] : [];
  const mine = processes.filter((process) => !process.hers);
  const named = (process) => wanted.some((word) => [plain(process.name), plain(process.description)].some((name) => name && (name === word || (word.length >= 2 && name.includes(word)))));
  const exactly = (process) => wanted.some((word) => [plain(process.name), plain(process.description)].includes(word));
  const withWindow = mine.filter((process) => windows.some((window) => window.pid === process.pid));
  const hungFirst = (owners) => {
    const hung = owners.filter((process) => windows.some((window) => window.pid === process.pid && window.hung));
    return hung.length ? hung : owners;
  };
  const allowed = (list) => list.filter((process) => !isProtected(process, ownPaths));

  if (!wanted.length) {
    const hung = withWindow.filter((process) => windows.some((window) => window.pid === process.pid && window.hung));
    return { programs: byProgram(allowed(hung)).map((owners) => describe(owners, mine, windows)) };
  }
  // By name; a title only counts when no program has that name (a web page called "微信" is not 微信).
  let owners = withWindow.filter(exactly);
  if (!owners.length) owners = withWindow.filter(named);
  if (!owners.length) owners = withWindow.filter((process) => windows.some((window) => window.pid === process.pid && wanted.some((word) => plain(window.title).includes(word))));
  if (owners.length) {
    const free = allowed(owners);
    return free.length ? { programs: byProgram(free).map((group) => describe(hungFirst(group), mine, windows)) } : { programs: [], protectedName: owners[0].name };
  }
  // No window left, still running in the back ("关了又打不开"): only when it is clearly one program.
  const back = mine.filter(exactly);
  const free = allowed(back);
  if (back.length && !free.length) return { programs: [], protectedName: back[0].name };
  const roots = byProgram(free).map((group) => group.filter((process) => !group.some((other) => other.pid === process.parent)));
  if (roots.some((group) => group.length > 1)) return { programs: [], unclear: { count: roots.flat().length, name: roots.flat()[0].name } };
  // Nothing: what is open, so she can pick the right name (“谷歌浏览器” is “Google Chrome” here).
  if (!roots.length) return { open: byProgram(allowed(withWindow)).map(([first]) => first.description || first.name).slice(0, 20), programs: [] };
  return { programs: roots.map((group) => describe(group, mine, windows)) };
}

function createProgramEndService({ dryRun = isDryRun(), log, now = Date.now, ownPaths = [], platform = process.platform, runScript } = {}) {
  const runJson = createJsonScriptRunner(runScript);
  const tickets = new Map();
  const publicProgram = ({ processes: _processes, ...program }) => program;

  async function find(words) {
    const found = findPrograms(await runJson(INSPECT, 10_000), words, ownPaths);
    const programs = found.programs.slice(0, 6);
    if (programs.length !== 1) return { ...found, ok: true, programs: programs.map(publicProgram) };
    const ticket = `${now()}-${Math.random().toString(36).slice(2)}`;
    tickets.clear();
    tickets.set(ticket, { at: now(), program: programs[0] });
    return { ok: true, programs: programs.map(publicProgram), ticket };
  }

  async function end(ticket) {
    const found = tickets.get(ticket);
    tickets.delete(ticket);
    if (!found || now() - found.at > TICKET_MS) return { error: 'expired', ok: false };
    if (dryRun) return { dryRun, ok: true };
    const result = await runJson(endScript(found.program.processes), 10_000);
    log?.('program end', { asked: found.program.processes.length, denied: result.denied.length, ended: result.ended, left: result.left.length });
    if (result.denied.length) return { error: 'denied', ok: false };
    return result.left.length ? { error: 'still-running', ok: false } : { ok: true };
  }

  return async function control({ action, name, ticket } = {}) {
    if (platform !== 'win32') return { error: '现在只支持 Windows。', ok: false };
    try {
      if (action === 'find') return await find(name);
      if (action === 'end') return await end(ticket);
      return { error: `不支持的动作：${action}`, ok: false };
    } catch (error) {
      return failure(error);
    }
  };
}

module.exports = { createProgramEndService, findPrograms };
