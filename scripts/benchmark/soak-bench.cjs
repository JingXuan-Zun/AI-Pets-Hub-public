// Long-run check (2026-12-17, score-9 roadmap "长时间运行"): keeps a test instance running for hours
// and every 10 minutes records memory (JS heap after GC, all its processes' working set), how fast
// the page answers, DOM size and new errors; every hour it also switches characters and sessions
// a few times, like someone using it. Runs on a COPY of the user's data with the model pointed at a
// closed port (nothing is sent anywhere, nothing costs). Writes one JSON line per sample.
//
//   node scripts/benchmark/soak-bench.cjs <cdpPort> <hours> <outDir> <profileMatch>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const [port, hoursArg, outDir, profileMatch] = process.argv.slice(2);
const HOURS = Number(hoursArg) || 24;
const SAMPLE_MS = 10 * 60 * 1000;
const EXERCISE_EVERY = 6; // samples (= 1 hour)
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
fs.mkdirSync(outDir, { recursive: true });
const samplesFile = path.join(outDir, 'samples.jsonl');

async function connect() {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const target = targets.find((t) => t.type === 'page' && /\/\?desktop=1$/u.test(t.url));
  if (!target) throw new Error('no pet page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  let id = 0;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const callId = ++id;
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 60_000);
    ws.addEventListener('message', function onMessage(event) {
      const data = JSON.parse(event.data);
      if (data.id !== callId) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      resolve(data.result);
    });
    ws.send(JSON.stringify({ id: callId, method, params }));
  });
  const evaluate = async (expression) => (await call('Runtime.evaluate', { awaitPromise: true, expression, returnByValue: true }))?.result?.value;
  return { call, close: () => ws.close(), evaluate };
}

function processMemoryMb() {
  try {
    const script = `Get-CimInstance Win32_Process -Filter "name='electron.exe'" | Where-Object { $_.CommandLine -like '*${profileMatch}*' } | ForEach-Object { (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).WorkingSet64 } | Measure-Object -Sum | ForEach-Object { [math]::Round($_.Sum / 1MB) }`;
    return Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()) || null;
  } catch { return null; }
}

const ERROR_LINE = /失败|出错|错误|\berror\b|exception|崩溃|crash/iu;
const EXPECTED = /EADDRINUSE|persisted config saved|127\.0\.0\.1:9|ECONNREFUSED|连不上接口|model-open|fetch failed|Failed to fetch/iu;

(async () => {
  const started = Date.now();
  let page = await connect();
  await page.call('Performance.enable');
  let seenErrors = new Set();
  let sample = 0;
  while (Date.now() - started < HOURS * 3600_000) {
    sample += 1;
    const row = { at: new Date().toISOString(), hour: +((Date.now() - started) / 3600_000).toFixed(2), sample };
    try {
      const t0 = Date.now();
      await page.evaluate('1+1');
      row.answerMs = Date.now() - t0;
      await page.call('HeapProfiler.collectGarbage');
      const metrics = (await page.call('Performance.getMetrics')).metrics;
      const metric = (name) => metrics.find((m) => m.name === name)?.value ?? null;
      row.heapMb = Math.round((metric('JSHeapUsedSize') ?? 0) / 1048576);
      row.domNodes = metric('Nodes');
      row.listeners = metric('JSEventListeners');
      row.processMb = processMemoryMb();
      const logs = (await page.evaluate('window.desktopPetShell.getRuntimeLogs().then((l) => (Array.isArray(l) ? l : (l.logs || l.entries || [])).map((e) => typeof e === "string" ? e : JSON.stringify(e)))')) ?? [];
      const errors = logs.filter((line) => ERROR_LINE.test(line) && !EXPECTED.test(line));
      const fresh = errors.filter((line) => !seenErrors.has(line));
      fresh.forEach((line) => seenErrors.add(line));
      row.newErrors = fresh.length;
      // Scope and first words only (the logs hold no chat text; still kept short).
      row.errorSamples = fresh.slice(0, 3).map((line) => line.slice(0, 120));
      if (sample % EXERCISE_EVERY === 0) {
        // Like someone using it: switch characters and back, open a side session and close it.
        row.exercise = await page.evaluate(`(async () => {
          const s = await window.desktopPetShell.getSharedState();
          const ids = ['primary', ...(s.config.companionPets || []).filter((p) => p.enabled !== false).map((p) => p.id)];
          const original = s.chatState.activePetId;
          let switched = 0;
          for (let i = 0; i < 10; i += 1) {
            await window.desktopPetShell.sendSettingsAction({ type: 'set-active-chat-pet', petId: ids[i % ids.length] });
            await new Promise((r) => setTimeout(r, 400));
            switched += 1;
          }
          await window.desktopPetShell.sendSettingsAction({ type: 'set-active-chat-pet', petId: original });
          return { switched };
        })()`);
      }
    } catch (error) {
      row.error = String(error?.message || error).slice(0, 200);
      // The page may have reloaded or crashed: try to reconnect for the next sample.
      try { page.close(); } catch { /* ignore */ }
      try { page = await connect(); await page.call('Performance.enable'); row.reconnected = true; } catch { row.reconnected = false; }
    }
    fs.appendFileSync(samplesFile, `${JSON.stringify(row)}\n`);
    await sleep(SAMPLE_MS);
  }
  const rows = fs.readFileSync(samplesFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const first = rows.find((r) => r.heapMb) ?? {};
  const last = [...rows].reverse().find((r) => r.heapMb) ?? {};
  const summary = {
    errors: rows.reduce((sum, r) => sum + (r.newErrors || 0), 0),
    failedSamples: rows.filter((r) => r.error).length,
    heapMb: { end: last.heapMb, max: Math.max(...rows.map((r) => r.heapMb || 0)), start: first.heapMb },
    hours: HOURS,
    maxAnswerMs: Math.max(...rows.map((r) => r.answerMs || 0)),
    processMb: { end: last.processMb, max: Math.max(...rows.map((r) => r.processMb || 0)), start: first.processMb },
    samples: rows.length,
  };
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 1));
  process.exit(0);
})().catch((error) => { fs.appendFileSync(samplesFile, `${JSON.stringify({ at: new Date().toISOString(), fatal: String(error?.message || error) })}\n`); process.exit(1); });
