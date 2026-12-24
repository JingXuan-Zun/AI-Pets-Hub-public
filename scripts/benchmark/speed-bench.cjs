// Task speed check (2026-12-15, fast computer-use research): sends each task, samples every 100 ms
// and reports where the time went — first reaction, model rounds, tool time, approvals, total.
// Replies are never printed (persona data is handled blind); a task's success is checked by a
// keyword or by the computer's state, reported as yes/no.
//
//   CDP_PORT=9341 node scripts/benchmark/speed-bench.cjs <resultFile> [taskIds...]
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Notepad writes into a saved file (12-16): Windows 11 Notepad keeps unsaved tabs, so an unsaved
// test text would stay in the user's Notepad; and the file shows whether the words really went in.
const NOTE_DIR = process.env.SPEED_BENCH_NOTES || path.join(require('os').tmpdir(), 'speed-bench-notes');
fs.mkdirSync(NOTE_DIR, { recursive: true });
const runStamp = () => new Date().toTimeString().slice(0, 8).replace(/:/gu, '');
function makeTasks() {
  const stamp = runStamp();
  const sentence = `测速记录${stamp}`;
  const file = `${NOTE_DIR}\\note-${stamp}.txt`;
  return [
    { id: 'notepad-save', text: `打开记事本，写一句「${sentence}」，保存到 ${file}`, check: { fileHas: { file, text: sentence } } },
    { id: 'calculator', text: '用计算器算一下 37 乘 48', check: { replyMatch: '1[,，]?776|一千七百七十六' } },
    { id: 'move-window', text: '把记事本窗口挪到屏幕右下角', check: { process: 'notepad' } },
    { id: 'close-both', text: '把记事本和计算器都关掉', check: { noProcess: ['notepad', 'CalculatorApp'] } },
  ];
}

const [resultFile, runsArg, ...only] = process.argv.slice(2);
const RUNS = Number(runsArg) || 1;
const port = process.env.CDP_PORT || 9341;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function processRunning(name) {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Name '${name}' -ErrorAction SilentlyContinue | Measure-Object).Count`], { encoding: 'utf8' });
    return Number(out.trim()) > 0;
  } catch { return false; }
}

async function page() {
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((p) => p.type === 'page' && p.url.endsWith('desktop=1'));
  const ws = new WebSocket(pages[0].webSocketDebuggerUrl);
  await new Promise((resolve) => { ws.onopen = resolve; });
  let id = 0;
  return (expression) => new Promise((resolve) => {
    const callId = ++id;
    ws.addEventListener('message', function onMessage(event) {
      const data = JSON.parse(event.data);
      if (data.id !== callId) return;
      ws.removeEventListener('message', onMessage);
      resolve(data.result?.result?.value ?? { error: data.result?.exceptionDetails?.exception?.description?.slice(0, 300) });
    });
    ws.send(JSON.stringify({ id: callId, method: 'Runtime.evaluate', params: { awaitPromise: true, expression, returnByValue: true } }));
  });
}

const RUN = (text, maxSeconds, replyHas) => `(async () => {
  const { desktopPetChatStore: st } = await import('/src/chatStore.ts');
  const reg = await import('/src/components/chat/runController/agentLoopApprovalRegistry.ts');
  // Dev-only per-round trace (conversationToolStream.ts): one line per round that called tools.
  const trace = (globalThis.__conversationLoopTrace ??= []);
  const traceBefore = trace.length;
  const before = st.getState().messages.length;
  const t0 = Date.now(); const s = () => +((Date.now() - t0) / 1000).toFixed(1);
  const steps = new Map(); let firstText = null; let firstStep = null; let approvals = 0; let approvalWait = 0; let quietSince = 0;
  window.desktopPetShell.sendSettingsAction({ type: 'send-chat-message', text: ${JSON.stringify(text)} });
  while (Date.now() - t0 < ${maxSeconds * 1000}) {
    const state = st.getState(); const msgs = state.messages.slice(before);
    for (const m of msgs) {
      if (firstText === null && m.role !== 'user' && (m.text || '').trim()) firstText = s();
      for (const step of m.agentLoopRun?.steps ?? []) {
        if (firstStep === null) firstStep = s();
        const known = steps.get(step.index);
        if (!known) steps.set(step.index, { name: (step.text || '').slice(0, 24), start: s(), end: null, status: step.status });
        else if (known.status !== step.status) { known.status = step.status; if (/done|failed|error|completed|skipped/u.test(step.status)) known.end = s(); }
      }
    }
    const pending = reg.latestPendingAgentLoopApprovalId();
    if (pending) { const a = Date.now(); reg.resolveAgentLoopApproval(pending, 'approve'); approvals += 1; approvalWait += Date.now() - a; }
    const busy = state.isTyping || state.isSpeaking;
    if (!busy && firstText !== null) { quietSince ||= Date.now(); if (Date.now() - quietSince > 2500) break; } else quietSince = 0;
    await new Promise((r) => setTimeout(r, 100));
  }
  const total = +((Date.now() - t0) / 1000 - (quietSince ? (Date.now() - quietSince) / 1000 : 0)).toFixed(1);
  const fresh = trace.slice(traceBefore);
  const rounds = fresh.filter((line) => /第\\d+轮 /u.test(line));
  const noToolFirst = fresh.some((line) => /第1轮没有调用工具/u.test(line));
  // Tool names only: the identifier-like words of each round line.
  const toolNames = rounds.map((line) => (line.replace(/^.*?第\\d+轮 /u, '').match(/\\b[a-z][a-z0-9_]*(?:[.:][a-z0-9_]+)*/giu) || []).filter((word) => /_|\\./u.test(word) || word.length > 3).slice(0, 4).join('+'));
  const reply = st.getState().messages.slice(before).filter((m) => m.role !== 'user').map((m) => m.text || '').join(' ');
  const stepList = [...steps.values()];
  const toolSeconds = +stepList.reduce((sum, step) => sum + (step.end !== null ? step.end - step.start : 0), 0).toFixed(1);
  return { approvals, noToolFirst, firstStep, replyMatch: ${JSON.stringify(replyHas || '')} ? new RegExp(${JSON.stringify(replyHas || 'x')}, 'u').test(reply) : null, firstText, rounds: rounds.length, steps: stepList.map((step) => ({ name: step.name, sec: step.end !== null ? +(step.end - step.start).toFixed(1) : null })), toolNames, toolSeconds, total };
})()`;

(async () => {
  const evaluate = await page();
  fs.mkdirSync(NOTE_DIR, { recursive: true });
  const results = [];
  for (let run = 1; run <= RUNS; run += 1) {
  for (const task of makeTasks().filter((t) => !only.length || only.includes(t.id))) {
    const r = await evaluate(RUN(task.text, 180, task.check.replyMatch));
    await sleep(1500);
    let ok = null;
    if (task.check.replyMatch) ok = r.replyMatch;
    if (task.check.fileHas) ok = fs.existsSync(task.check.fileHas.file) && fs.readFileSync(task.check.fileHas.file, 'utf8').includes(task.check.fileHas.text);
    if (task.check.process) ok = processRunning(task.check.process);
    if (task.check.noProcess) ok = task.check.noProcess.every((name) => !processRunning(name));
    const row = { id: task.id, ok, run, ...r, modelSeconds: r.total != null ? +(r.total - r.toolSeconds).toFixed(1) : null };
    delete row.replyMatch;
    results.push(row);
    console.log(`#${run} ${task.id}: ok=${ok} total=${r.total}s firstText=${r.firstText}s firstStep=${r.firstStep}s rounds=${r.rounds} tools=${r.toolSeconds}s model≈${row.modelSeconds}s approvals=${r.approvals} | ${r.toolNames?.join(' / ')}`);
    await sleep(3000);
  }
  }
  // Median per task over the runs.
  const median = (values) => { const v = values.filter((x) => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
  const summary = Object.fromEntries([...new Set(results.map((r) => r.id))].map((id) => {
    const rows = results.filter((r) => r.id === id);
    return [id, { ok: `${rows.filter((r) => r.ok).length}/${rows.length}`, total: median(rows.map((r) => r.total)), firstText: median(rows.map((r) => r.firstText)), rounds: median(rows.map((r) => r.rounds)), tools: median(rows.map((r) => r.toolSeconds)) }];
  }));
  console.log('MEDIAN ' + JSON.stringify(summary));
  fs.mkdirSync(path.dirname(resultFile), { recursive: true });
  fs.writeFileSync(resultFile, JSON.stringify({ at: new Date().toISOString(), results, summary }, null, 1));
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
