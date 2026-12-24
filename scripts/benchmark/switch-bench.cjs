// Switching check (2026-12-15, score-9 roadmap step 2, "反复切换"): switches the chat model,
// the character, the chat session and the persona mode N times each, then changes things from the
// settings window and the pet window at the same moment, and checks that nothing was lost or left
// changed: characters, memories, the memory graph, sessions, chat, "关于你", proposals, model setups.
// Runs on a COPY of the user's data in a second dev instance, with every model address pointed at a
// closed local port (no model call can succeed or cost anything). Contents are compared by hash and
// never printed (persona data is handled blind); only key names and counts are reported.
//
//   node scripts/benchmark/switch-bench.cjs <cdpPort> <profileDir> <rounds> <resultFile>
const fs = require('fs');
const path = require('path');

const [port, profileDir, roundsArg, resultFile] = process.argv.slice(2);
const ROUNDS = Number(roundsArg) || 100;
const CONFIG = 'desktop-pet-config.v1.json';
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const log = (line) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);

// Same hash on both sides (page and disk): stable key order, FNV-1a, plus the length.
const HASH_SOURCE = `
const stable = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
};
const hash = (value) => { const text = stable(value); let x = 2166136261; for (let i = 0; i < text.length; i += 1) { x ^= text.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36) + ':' + text.length; };
const keyHashes = (object) => Object.fromEntries(Object.keys(object || {}).sort().map((key) => [key, hash(object[key])]));
`;
// eslint-disable-next-line no-new-func
const { hash, keyHashes } = new Function(`${HASH_SOURCE}; return { hash, keyHashes };`)();

async function connect(match) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const target = targets.find((t) => t.type === 'page' && match(t.url));
    if (target) {
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve) => ws.addEventListener('open', resolve));
      let id = 0;
      const call = (method, params = {}) => new Promise((resolve) => {
        const callId = ++id;
        const onMessage = (event) => { const data = JSON.parse(event.data); if (data.id === callId) { ws.removeEventListener('message', onMessage); resolve(data.result); } };
        ws.addEventListener('message', onMessage);
        ws.send(JSON.stringify({ id: callId, method, params }));
      });
      const evaluate = async (expression) => {
        const result = await call('Runtime.evaluate', { awaitPromise: true, expression, returnByValue: true });
        if (result?.exceptionDetails) throw new Error(`page error: ${result.exceptionDetails.exception?.description?.slice(0, 300) ?? 'unknown'}`);
        return result?.result?.value;
      };
      return { call, evaluate, close: () => ws.close() };
    }
    await sleep(1000);
  }
  throw new Error('page not found');
}

// Everything that must survive, as hashes (page side).
const FINGERPRINT = `(async () => {
  ${HASH_SOURCE}
  const s = await window.desktopPetShell.getSharedState();
  const c = s.config;
  const pets = [['primary', c.personality], ...(c.companionPets || []).map((p) => [p.id, p.personality])];
  const { createNeuralMemoryRepository } = await import('/src/neural-memory/neuralMemoryStaging.ts');
  const repo = createNeuralMemoryRepository();
  const graph = {};
  const ledger = {};
  for (const [id] of pets) {
    const loaded = await repo.load(id);
    const nodes = loaded.status === 'ok' ? loaded.record.graph.nodes.filter((n) => n.status !== 'deleted').map((n) => [n.nodeId, n.influenceSummary, n.status]).sort() : [];
    graph[id] = { count: nodes.length, hash: hash(nodes) };
    ledger[id] = hash(localStorage.getItem('desktop-pet.memory-ledger.v1:' + id));
  }
  const messages = s.chatState.messages || [];
  const byScope = {};
  for (const m of messages) { const key = (m.chatMode || 'single') + ':' + (m.petId || '-') + ':' + (m.sessionId || 'main'); byScope[key] = (byScope[key] || 0) + 1; }
  return {
    personality: Object.fromEntries(pets.map(([id, p]) => [id, keyHashes(p)])),
    slots: hash((c.companionPets || []).map((p) => ({ ...p, personality: undefined, position: undefined, stats: undefined, currentAction: undefined }))),
    settings: keyHashes(c.settings),
    chatSessions: hash(c.chatSessions || null),
    proposals: hash((c.neuralMemoryProposals || []).map((p) => p.id).sort()),
    graph, ledger,
    messages: { count: messages.length, byScope, ids: hash(messages.map((m) => m.id)) },
  };
})()`;

function diff(before, after, prefix = '') {
  const out = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    const a = before?.[key];
    const b = after?.[key];
    if (a && b && typeof a === 'object' && typeof b === 'object') out.push(...diff(a, b, `${prefix}${key}.`));
    else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${prefix}${key}`);
  }
  return out;
}

// Keys are stored as references by the main process: compared only as there / not there.
const SECRET_KEY = /ApiKey$|AccessToken$|Password$/u;
// On disk they are encrypted objects the loader does not read back as text: left out here, and
// checked separately as "set on both sides" from the raw file.
const withoutSecrets = (settings) => Object.fromEntries(Object.entries(settings || {}).filter(([key]) => !SECRET_KEY.test(key)).map(([key, value]) => [key,
  key === 'apiProfiles' && Array.isArray(value) ? value.map((profile) => ({ ...profile, apiKey: undefined })) : value]));

/** The saved file, read the way the app reads it (normalized), in the same shape as the page fingerprint. */
async function diskFingerprint(page) {
  const text = fs.readFileSync(path.join(profileDir, CONFIG), 'utf8');
  return page.evaluate(`(async () => {
    ${HASH_SOURCE}
    const { normalizePetConfig } = await import('/src/petConfigNormalization.ts');
    const raw = JSON.parse(${JSON.stringify(text)});
    const c = normalizePetConfig(raw.config ?? raw);
    const pets = [['primary', c.personality], ...(c.companionPets || []).map((p) => [p.id, p.personality])];
    const withoutSecrets = ${withoutSecrets.toString()};
    const SECRET_KEY = ${SECRET_KEY.toString()};
    return {
      personality: Object.fromEntries(pets.map(([id, p]) => [id, keyHashes(p)])),
      settings: keyHashes(withoutSecrets(c.settings)),
      chatSessions: hash(c.chatSessions || null),
    };
  })()`);
}

/** The running config in the same shape (secrets as there / not there). */
const MEMORY_SAVE_SHAPE = `(async () => {
  ${HASH_SOURCE}
  const c = (await window.desktopPetShell.getSharedState()).config;
  const pets = [['primary', c.personality], ...(c.companionPets || []).map((p) => [p.id, p.personality])];
  const withoutSecrets = ${withoutSecrets.toString()};
  const SECRET_KEY = ${SECRET_KEY.toString()};
  return {
    personality: Object.fromEntries(pets.map(([id, p]) => [id, keyHashes(p)])),
    settings: keyHashes(withoutSecrets(c.settings)),
    chatSessions: hash(c.chatSessions || null),
  };
})()`;

function stats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { max: sorted.at(-1), n: sorted.length, p50: at(0.5), p95: at(0.95) };
}

async function main() {
  const pet = await connect((url) => /\/\?desktop=1$/u.test(url));
  await pet.evaluate('window.desktopPetShell.openSettingsWindow()');
  const settingsPage = await connect((url) => url.includes('panel=settings'));
  await sleep(4000);
  await pet.call('Performance.enable');
  const heap = async () => {
    await pet.call('HeapProfiler.collectGarbage');
    const metrics = await pet.call('Performance.getMetrics');
    return Math.round((metrics.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576);
  };
  const shared = () => pet.evaluate('window.desktopPetShell.getSharedState()');
  const waitFor = async (expression, timeoutMs = 8000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await pet.evaluate(expression)) return Date.now() - started;
      await sleep(40);
    }
    return null;
  };
  const sendFromSettings = (body) => settingsPage.evaluate(`(async () => {
    const s = await window.desktopPetShell.getSharedState();
    const base = s.config;
    const config = (${body})(base);
    await window.desktopPetShell.sendSettingsAction({ type: 'update-config', baseConfig: base, config, persist: true });
    return true;
  })()`);
  const logStart = (await pet.evaluate('window.desktopPetShell.getRuntimeLogs().then((l) => (Array.isArray(l) ? l : (l.logs || l.entries || [])).length)')) ?? 0;

  const start = await shared();
  const startConfig = start.config;
  const before = await pet.evaluate(FINGERPRINT);
  const heapStart = await heap();
  const timings = { character: [], concurrent: [], model: [], persona: [], session: [] };
  const misses = { background: 0, character: 0, concurrent: 0, model: 0, persona: 0, session: 0 };
  log(`start: ${Object.keys(before.personality).length} characters, ${before.messages.count} messages, heap ${heapStart} MB`);

  // 1. Model: back and forth between the saved setups (sent from the settings window, like a click there).
  const profiles = (startConfig.settings.apiProfiles || []).map((p) => p.id);
  const originalModel = await pet.evaluate(`import('/src/settings/apiProfiles.ts').then(async (m) => m.activeApiProfile((await window.desktopPetShell.getSharedState()).config.settings)?.id ?? null)`);
  if (profiles.length >= 2) {
    for (let i = 0; i < ROUNDS; i += 1) {
      const id = profiles[(profiles.indexOf(originalModel) + 1 + i) % profiles.length];
      await settingsPage.evaluate(`(async () => {
        const m = await import('/src/settings/apiProfiles.ts');
        const s = await window.desktopPetShell.getSharedState();
        const base = s.config;
        const profile = m.readApiProfiles(base.settings).find((p) => p.id === ${JSON.stringify(id)});
        const config = { ...base, settings: { ...base.settings, ...m.applyApiProfile(base.settings, profile) } };
        await window.desktopPetShell.sendSettingsAction({ type: 'update-config', baseConfig: base, config, persist: true });
      })()`);
      const ms = await waitFor(`import('/src/settings/apiProfiles.ts').then(async (m) => m.activeApiProfile((await window.desktopPetShell.getSharedState()).config.settings)?.id === ${JSON.stringify(id)})`);
      if (ms === null) misses.model += 1; else timings.model.push(ms);
    }
    log(`model: ${ROUNDS} switches, missed ${misses.model}`);
  } else log('model: fewer than 2 saved setups, skipped');

  // 2. Character: the chat window's character list.
  const petIds = [['primary', startConfig.personality], ...(startConfig.companionPets || []).filter((p) => p.enabled !== false).map((p) => [p.id, p.personality])].map(([id]) => id);
  const originalActive = start.chatState.activePetId;
  for (let i = 0; i < ROUNDS; i += 1) {
    const id = petIds[(petIds.indexOf(originalActive) + 1 + i) % petIds.length];
    await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'set-active-chat-pet', petId: ${JSON.stringify(id)} })`);
    const ms = await waitFor(`window.desktopPetShell.getSharedState().then((s) => s.chatState.activePetId === ${JSON.stringify(id)})`);
    if (ms === null) misses.character += 1; else timings.character.push(ms);
  }
  log(`character: ${ROUNDS} switches, missed ${misses.character}`);

  // 3. Session: two extra sessions on one character, switched round, then deleted again.
  const sessionPet = petIds.find((id) => id !== 'primary') ?? 'primary';
  const sessionsOf = `(await import('/src/chat-sessions/chatSessions.ts'))`;
  const activeSession = `(async () => ${sessionsOf}.activeChatSessionId((await window.desktopPetShell.getSharedState()).config, ${JSON.stringify(sessionPet)}))()`;
  const originalSession = await pet.evaluate(activeSession);
  const created = [];
  for (let n = 0; n < 2; n += 1) {
    await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'create', petId: ${JSON.stringify(sessionPet)}, title: 'switch-bench ${n}' })`);
    await sleep(400);
    created.push(await pet.evaluate(activeSession));
  }
  const ring = [originalSession, ...created.filter((id) => id && id !== originalSession)];
  for (let i = 0; i < ROUNDS; i += 1) {
    const id = ring[(i + 1) % ring.length];
    await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'switch', petId: ${JSON.stringify(sessionPet)}, sessionId: ${JSON.stringify(id)} })`);
    const ms = await waitFor(`${activeSession}.then((id) => id === ${JSON.stringify(id)})`);
    if (ms === null) misses.session += 1; else timings.session.push(ms);
  }
  await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'switch', petId: ${JSON.stringify(sessionPet)}, sessionId: ${JSON.stringify(originalSession)} })`);
  for (const id of ring.slice(1)) {
    await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'delete', petId: ${JSON.stringify(sessionPet)}, sessionId: ${JSON.stringify(id)} })`);
    await sleep(300);
  }
  log(`session: ${ROUNDS} switches over ${ring.length} sessions, missed ${misses.session}`);

  // 4. Persona mode: prompt persona <-> knowledge memory on one character (an even number: ends as it was).
  const personaPet = sessionPet;
  const personaPath = personaPet === 'primary' ? 'base.personality' : `base.companionPets.find((p) => p.id === ${JSON.stringify(personaPet)}).personality`;
  const personaUpdate = (value) => `(base) => {
    const set = (p) => ({ ...p, neuralPersonaChatEnabled: ${value} });
    return ${JSON.stringify(personaPet)} === 'primary'
      ? { ...base, personality: set(base.personality) }
      : { ...base, companionPets: base.companionPets.map((p) => (p.id === ${JSON.stringify(personaPet)} ? { ...p, personality: set(p.personality) } : p)) };
  }`;
  const originalPersona = await pet.evaluate(`window.desktopPetShell.getSharedState().then((s) => { const base = s.config; return ${personaPath}.neuralPersonaChatEnabled === true; })`);
  const personaRounds = ROUNDS % 2 ? ROUNDS + 1 : ROUNDS;
  for (let i = 0; i < personaRounds; i += 1) {
    const value = i % 2 === 0 ? !originalPersona : originalPersona;
    await sendFromSettings(personaUpdate(value));
    const ms = await waitFor(`window.desktopPetShell.getSharedState().then((s) => { const base = s.config; return (${personaPath}.neuralPersonaChatEnabled === true) === ${value}; })`);
    if (ms === null) misses.persona += 1; else timings.persona.push(ms);
  }
  log(`persona: ${personaRounds} switches, missed ${misses.persona}`);

  // 5. Both windows at the same moment: the settings window changes a speech speed while the pet
  //    window switches the session; both changes must stick.
  const ratePet = personaPet;
  const originalRate = await pet.evaluate(`window.desktopPetShell.getSharedState().then((s) => { const base = s.config; return ${personaPath}.speechPlaybackRate ?? null; })`);
  const half = Math.max(2, Math.floor(ROUNDS / 2));
  let lostSettings = 0;
  let lostSession = 0;
  let extra = null;
  const concurrentLost = [];
  await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'create', petId: ${JSON.stringify(ratePet)}, title: 'switch-bench concurrent' })`);
  await sleep(400);
  extra = await pet.evaluate(activeSession);
  for (let i = 0; i < half; i += 1) {
    const rate = i % 2 === 0 ? 1.15 : 0.95;
    const session = i % 2 === 0 ? originalSession : extra;
    const t0 = Date.now();
    await Promise.all([
      sendFromSettings(`(base) => {
        const set = (p) => ({ ...p, speechPlaybackRate: ${rate} });
        return ${JSON.stringify(ratePet)} === 'primary' ? { ...base, personality: set(base.personality) }
          : { ...base, companionPets: base.companionPets.map((p) => (p.id === ${JSON.stringify(ratePet)} ? { ...p, personality: set(p.personality) } : p)) };
      }`),
      pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'switch', petId: ${JSON.stringify(ratePet)}, sessionId: ${JSON.stringify(session)} })`),
    ]);
    const okRate = await waitFor(`window.desktopPetShell.getSharedState().then((s) => { const base = s.config; return ${personaPath}.speechPlaybackRate === ${rate}; })`, 4000);
    const okSession = await waitFor(`${activeSession}.then((id) => id === ${JSON.stringify(session)})`, 4000);
    await sleep(300);
    // Still both there a moment later (a late write must not undo the other one).
    const still = await pet.evaluate(`window.desktopPetShell.getSharedState().then(async (s) => { const base = s.config; return { rate: ${personaPath}.speechPlaybackRate, session: ${sessionsOf}.activeChatSessionId(base, ${JSON.stringify(ratePet)}) }; })`);
    if (okRate === null || still.rate !== rate) { lostSettings += 1; concurrentLost.push({ round: i, side: 'settings', appliedAtFirst: okRate !== null }); }
    if (okSession === null || still.session !== session) { lostSession += 1; concurrentLost.push({ round: i, side: 'session', appliedAtFirst: okSession !== null }); }
    if (okRate !== null && okSession !== null) timings.concurrent.push(Date.now() - t0);
  }
  misses.concurrent = lostSettings + lostSession;
  // Put things back: the session, the speed, the extra session.
  await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'switch', petId: ${JSON.stringify(ratePet)}, sessionId: ${JSON.stringify(originalSession)} })`);
  await sleep(300);
  await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'chat-session', op: 'delete', petId: ${JSON.stringify(ratePet)}, sessionId: ${JSON.stringify(extra)} })`);
  await sendFromSettings(`(base) => {
    const set = (p) => { const next = { ...p }; if (${JSON.stringify(originalRate)} === null) delete next.speechPlaybackRate; else next.speechPlaybackRate = ${JSON.stringify(originalRate)}; return next; };
    return ${JSON.stringify(ratePet)} === 'primary' ? { ...base, personality: set(base.personality) }
      : { ...base, companionPets: base.companionPets.map((p) => (p.id === ${JSON.stringify(ratePet)} ? { ...p, personality: set(p.personality) } : p)) };
  }`);
  log(`concurrent: ${half} rounds, settings change lost ${lostSettings}, session switch lost ${lostSession}`);

  // 6. Background write vs another window (12-15): the settings window files a memory proposal;
  //    the pet window's 自动记住 writes it in the background (built on its own config ref) while the
  //    settings window changes a speech speed a moment later. Both must stick. No model involved.
  const neuralPet = petIds.find((id) => {
    const p = id === 'primary' ? startConfig.personality : startConfig.companionPets.find((c) => c.id === id)?.personality;
    return p?.neuralPersonaChatEnabled === true;
  });
  let backgroundLostRate = 0;
  let backgroundLostMemory = 0;
  const backgroundRounds = neuralPet ? Math.max(10, Math.floor(ROUNDS / 3)) : 0;
  const neuralPath = neuralPet === 'primary' ? 'base.personality' : `base.companionPets.find((p) => p.id === ${JSON.stringify(neuralPet)}).personality`;
  const neuralRate = neuralPet ? await pet.evaluate(`window.desktopPetShell.getSharedState().then((s) => { const base = s.config; return ${neuralPath}.speechPlaybackRate ?? null; })`) : null;
  for (let i = 0; i < backgroundRounds; i += 1) {
    const id = `proposal-switch-bench-${Date.now().toString(36)}-${i}`;
    const rate = i % 2 === 0 ? 1.1 : 0.9;
    await settingsPage.evaluate(`(async () => {
      const m = await import('/src/neural-memory/neuralMemoryProposalConfig.ts');
      const s = await window.desktopPetShell.getSharedState();
      const base = s.config;
      const config = m.appendNeuralMemoryProposals(base, [{ content: 'switch-bench 测试记忆 ' + ${JSON.stringify(id)}, createdAt: Date.now(), id: ${JSON.stringify(id)}, reason: 'test', roleId: ${JSON.stringify(neuralPet)}, sessionId: 'main', sourceExcerpt: '', sourceMessageIds: [], type: 'experience' }]);
      await window.desktopPetShell.sendSettingsAction({ type: 'update-config', baseConfig: base, config, persist: true });
    })()`);
    await sleep((i * 37) % 260);
    await sendFromSettings(`(base) => {
      const set = (p) => ({ ...p, speechPlaybackRate: ${rate} });
      return ${JSON.stringify(neuralPet)} === 'primary' ? { ...base, personality: set(base.personality) }
        : { ...base, companionPets: base.companionPets.map((p) => (p.id === ${JSON.stringify(neuralPet)} ? { ...p, personality: set(p.personality) } : p)) };
    }`);
    // Remembered: off the proposal list and in her graph.
    const remembered = await waitFor(`(async () => {
      const s = await window.desktopPetShell.getSharedState();
      if ((s.config.neuralMemoryProposals || []).some((p) => p.id === ${JSON.stringify(id)})) return false;
      const { createNeuralMemoryRepository } = await import('/src/neural-memory/neuralMemoryStaging.ts');
      const loaded = await createNeuralMemoryRepository().load(${JSON.stringify(neuralPet)});
      return loaded.status === 'ok' && loaded.record.graph.nodes.some((n) => n.nodeId === 'memory-' + ${JSON.stringify(id)});
    })()`, 15000);
    await sleep(600);
    const stillRate = await pet.evaluate(`window.desktopPetShell.getSharedState().then((s) => { const base = s.config; return ${neuralPath}.speechPlaybackRate; })`);
    if (remembered === null) backgroundLostMemory += 1;
    if (stillRate !== rate) backgroundLostRate += 1;
  }
  misses.background = backgroundLostRate + backgroundLostMemory;
  if (neuralPet) {
    await sendFromSettings(`(base) => {
      const set = (p) => { const next = { ...p }; if (${JSON.stringify(neuralRate)} === null) delete next.speechPlaybackRate; else next.speechPlaybackRate = ${JSON.stringify(neuralRate)}; return next; };
      return ${JSON.stringify(neuralPet)} === 'primary' ? { ...base, personality: set(base.personality) }
        : { ...base, companionPets: base.companionPets.map((p) => (p.id === ${JSON.stringify(neuralPet)} ? { ...p, personality: set(p.personality) } : p)) };
    }`);
  }
  log(`background: ${backgroundRounds} rounds on ${neuralPet ?? 'none'}, speed change lost ${backgroundLostRate}, memory not written ${backgroundLostMemory}`);

  // Back to how it started: model and character.
  if (originalModel) {
    await settingsPage.evaluate(`(async () => {
      const m = await import('/src/settings/apiProfiles.ts');
      const s = await window.desktopPetShell.getSharedState();
      const base = s.config;
      const profile = m.readApiProfiles(base.settings).find((p) => p.id === ${JSON.stringify(originalModel)});
      await window.desktopPetShell.sendSettingsAction({ type: 'update-config', baseConfig: base, config: { ...base, settings: { ...base.settings, ...m.applyApiProfile(base.settings, profile) } }, persist: true });
    })()`);
  }
  await pet.evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'set-active-chat-pet', petId: ${JSON.stringify(originalActive)} })`);
  await sleep(8000);

  const after = await pet.evaluate(FINGERPRINT);
  const heapEnd = await heap();
  const changed = diff(before, after);
  // Saved to disk the same as in memory (personality, settings, sessions).
  const disk = await diskFingerprint(pet);
  const inMemory = await pet.evaluate(MEMORY_SAVE_SHAPE);
  const notSaved = diff(inMemory, disk);
  // Keys: set in memory <=> set on disk (values never read).
  const rawDisk = JSON.parse(fs.readFileSync(path.join(profileDir, CONFIG), 'utf8'));
  const diskSettings = (rawDisk.config ?? rawDisk).settings || {};
  const memorySettings = (await shared()).config.settings;
  const keysNotSaved = Object.keys({ ...diskSettings, ...memorySettings }).filter((key) => SECRET_KEY.test(key) && Boolean(memorySettings[key]) !== Boolean(diskSettings[key]));
  const logs = (await pet.evaluate('window.desktopPetShell.getRuntimeLogs().then((l) => (Array.isArray(l) ? l : (l.logs || l.entries || [])).map((e) => typeof e === "string" ? e : JSON.stringify(e)))')) ?? [];
  const newLogs = logs.slice(logStart);
  // Only the scope and the first words (no chat text is logged; still kept short).
  const problems = newLogs.filter((line) => /失败|出错|错误|\berror\b|exception|崩溃/iu.test(line) && !/persisted config saved/u.test(line));
  const modelFailures = problems.filter((line) => /127\.0\.0\.1:9|ECONNREFUSED|fetch failed|Failed to fetch|模型|请求|handoff|接上|开口|连不上接口|model-open/iu.test(line));
  const otherProblems = problems.filter((line) => !modelFailures.includes(line)).map((line) => line.slice(0, 140));
  const result = {
    at: new Date().toISOString(),
    rounds: ROUNDS,
    misses,
    timingsMs: Object.fromEntries(Object.entries(timings).map(([key, values]) => [key, stats(values)])),
    heapMb: { end: heapEnd, start: heapStart },
    changedAfterRestore: changed,
    concurrentLost,
    // Switching the model points the key at the saved setup's own key: expected, nothing lost.
    expectedChanges: changed.filter((key) => SECRET_KEY.test(key)),
    notSavedToDisk: notSaved,
    keysNotSaved,
    messages: { after: after.messages.count, before: before.messages.count },
    logs: { modelFailures: modelFailures.length, otherProblems, total: newLogs.length },
  };
  fs.mkdirSync(path.dirname(resultFile), { recursive: true });
  fs.writeFileSync(resultFile, JSON.stringify(result, null, 1));
  log(JSON.stringify(result, null, 1));
  pet.close();
  settingsPage.close();
}

main().catch((error) => { console.error(error); process.exit(1); });
