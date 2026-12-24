// Memory test (2026-11-24): does she remember what you told her once the chat has moved on?
// Like Nomi's "25 seeded facts" test and the PersonaMem benchmark. Runs on a COPY of the user's
// data in a second dev instance, never on the real profile. Replies are scored by keywords and
// never printed (persona data is handled blind); they are saved next to the results for the user.
//
//   node scripts/benchmark/memory-bench.cjs prepare <profileDir> <petId> [windowTokens]
//   node scripts/benchmark/memory-bench.cjs run <cdpPort> <profileDir> <petId> <resultFile>
//   node scripts/benchmark/memory-bench.cjs recheck <cdpPort> <profileDir> <petId> <resultFile> [chatCount]
//
// recheck: on the SAME test profile days later, optionally after `chatCount` messages of everyday
//   chat (100–200 to see whether facts survive the summary being rewritten), asks again.
//
// prepare: copies the small data files, turns off outward features and voice, shrinks the chat
//   window (memoryDepth) so told facts leave the recent chat quickly ("a few days later"), and
//   marks this character's old chats as already summarized so only the test chat is folded in.
// run: tells the facts with small talk between, changes three of them later, waits for the
//   background memory upkeep, checks what was stored, then asks each fact and scores the answer.
const fs = require('fs');
const path = require('path');

// MEMORY_CASES=memory-cases-50.json picks the 50-case set (12-17: dates, secrets, never-told questions).
const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, process.env.MEMORY_CASES || 'memory-cases.json'), 'utf8'));
const NEURAL_DIR = 'neural-persona';
const CONFIG = 'desktop-pet-config.v1.json';
const HISTORY = 'desktop-pet-chat-history.v1.json';

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function configOf(raw) { return raw.config ?? raw; }
function slotPersonality(config, petId) {
  if (config.personality && (petId === 'main' || petId === config.personality.id)) return config.personality;
  const companion = (config.companionPets || []).find((pet) => pet.id === petId);
  return companion ? (companion.personality || companion) : null;
}
function hits(text, words) {
  const lower = String(text || '').toLowerCase();
  return words.some((word) => lower.includes(word.toLowerCase()));
}
function memoryText(personality) {
  const state = personality?.memoryState || {};
  return [...(state.items || []).map((item) => item.text), state.summary?.text || ''].join('\n');
}
// Knowledge-memory characters keep memories in their graph (one record file per character). The
// test words are made up, so scanning every record for them is enough; nothing is printed.
function neuralMemoryText(profileDir) {
  const dir = path.join(profileDir, NEURAL_DIR);
  if (!fs.existsSync(dir)) return '';
  return fs.readdirSync(dir).filter((name) => name.endsWith('.record.json')).map((name) => {
    try {
      const nodes = readJson(path.join(dir, name)).graph?.nodes || [];
      // Knowledge-memory nodes keep their words in influenceSummary / retrievalSummary / tags (12-17: label/content alone read nothing).
      return nodes.map((node) => [node.label, node.content, node.text, node.summary, node.influenceSummary, node.retrievalSummary, ...(Array.isArray(node.tags) ? node.tags : [])].filter((v) => typeof v === 'string').join(" ")).join("\n");
    } catch { return ''; }
  }).join('\n');
}
function storedText(profileDir, petId) {
  return [memoryText(slotPersonality(configOf(readJson(path.join(profileDir, CONFIG))), petId)), neuralMemoryText(profileDir)].join('\n');
}
/** Words that must be in memory for this case; null when nothing should be (never told). */
function storeWordsOf(item) {
  return item.kind === 'never-told' ? null : (item.storeWords || item.expect);
}
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyDir(path.join(from, entry.name), path.join(to, entry.name));
    else fs.copyFileSync(path.join(from, entry.name), path.join(to, entry.name));
  }
}

function prepare(profileDir, petId, windowTokens, sourceDir) {
  // sourceDir: a copy of the real data (the real Roaming folder is outside the Claude container).
  const source = sourceDir || path.join(process.env.APPDATA, 'ai-pets-hub');
  fs.rmSync(profileDir, { force: true, recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  for (const name of [CONFIG, 'desktop-pet-config.v1.backup.json', HISTORY, 'desktop-pet-chat-history.v1.backup.json', 'Local State', 'expression-library.json', 'voice-runtime-location.json']) {
    if (fs.existsSync(path.join(source, name))) fs.copyFileSync(path.join(source, name), path.join(profileDir, name));
  }
  if (fs.existsSync(path.join(source, NEURAL_DIR))) copyDir(path.join(source, NEURAL_DIR), path.join(profileDir, NEURAL_DIR));
  const now = Date.now();
  for (const name of [CONFIG, 'desktop-pet-config.v1.backup.json']) {
    const file = path.join(profileDir, name);
    if (!fs.existsSync(file)) continue;
    const raw = readJson(file);
    const config = configOf(raw);
    const s = config.settings || {};
    if (s.qqBridge) s.qqBridge.enabled = false;
    if (s.weixinBridge) s.weixinBridge.enabled = false;
    if (s.lifeCompanion) Object.assign(s.lifeCompanion, { desktopActivityAwareness: false, proactiveEnabled: false, screenWatchConsented: false, screenWatchEnabled: false, startupGreeting: false });
    s.webLearningEnabled = false;
    s.voiceEnabled = false;
    s.autoSpeakResponses = false;
    s.memoryDepth = windowTokens;
    const personality = slotPersonality(config, petId);
    if (!personality) throw new Error(`no character ${petId}`);
    // Old chats count as summarized already; only the test chat gets folded into the summary.
    personality.memoryState = personality.memoryState || {};
    const summary = personality.memoryState.summary;
    personality.memoryState.summary = { coveredUntil: now, text: summary?.text || '', updatedAt: summary?.updatedAt || now };
    fs.writeFileSync(file, JSON.stringify(raw));
  }
  // Facts she might already know from before would not test anything: listed (ids only).
  const config = configOf(readJson(path.join(profileDir, CONFIG)));
  const known = memoryText(slotPersonality(config, petId));
  let history = '';
  if (fs.existsSync(path.join(profileDir, HISTORY))) {
    const rawHistory = readJson(path.join(profileDir, HISTORY));
    const messages = rawHistory.messages || rawHistory.chatHistory || rawHistory;
    if (Array.isArray(messages)) history = messages.filter((m) => m.petId === petId).map((m) => m.text || '').join('\n');
  }
  const known2 = known + '\n' + neuralMemoryText(profileDir);
  // Facts she may know already, and never-told questions she might really have an answer to.
  const already = CASES.cases.filter((item) => {
    const words = item.kind === 'never-told' ? (item.probe || []) : (storeWordsOf(item) || []);
    return words.length && (hits(known2, words) || hits(history, words));
  }).map((item) => item.id);
  console.log(JSON.stringify({ alreadyKnownOrMentioned: already, profileDir, windowTokens }));
}

/**
 * One connection to the test pet. Each message first makes sure the test character is still the
 * active one (a hot reload or a switch must not send the rest to someone else), and any approval
 * card a fact happened to start is declined, so later messages are not stuck behind it.
 */
async function connect(port, petId) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === 'page' && /\/\?desktop=1$/u.test(t.url));
  if (!page) throw new Error('no main pet page on that port');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));
  let callId = 0;
  const evaluate = (expression) => new Promise((resolve) => {
    const id = ++callId;
    const onMessage = (event) => { const data = JSON.parse(event.data); if (data.id === id) { ws.removeEventListener('message', onMessage); resolve(data.result?.result?.value); } };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { awaitPromise: true, expression, returnByValue: true } }));
  });
  const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const chat = () => evaluate('window.desktopPetShell.getSharedState().then(s => s.chatState)');
  const log = (line) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);
  const stats = { approvalsDeclined: 0, switchedBack: 0 };
  const waitingApprovals = (s) => (s.messages || []).filter((m) => m.agentLoopRun?.pendingApproval || m.agentApproval?.status === 'pending').map((m) => m.id);
  async function declineApprovals() {
    for (let round = 0; round < 3; round += 1) {
      const ids = waitingApprovals(await chat());
      if (!ids.length) return;
      for (const id of ids) {
        await evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'resolve-agent-approval', messageId: ${JSON.stringify(id)}, decision: 'deny' })`);
        stats.approvalsDeclined += 1;
      }
      await sleep(3000);
    }
  }
  async function waitIdle(minMs) {
    await sleep(minMs);
    for (let i = 0; i < 180; i += 1) {
      const s = await chat();
      if (!s.isTyping && !s.isSpeaking) return;
      if (waitingApprovals(s).length) await declineApprovals();
      await sleep(1000);
    }
  }
  async function keepPet() {
    const s = await chat();
    if (s.activePetId === petId && s.chatMode === 'single') return;
    stats.switchedBack += 1;
    log('test character was not active, switching back');
    await evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'set-active-chat-pet', petId: ${JSON.stringify(petId)} })`);
    await waitIdle(3000);
  }
  async function say(text) {
    await declineApprovals();
    await keepPet();
    const since = Date.now();
    await evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'send-chat-message', text: ${JSON.stringify(text)} })`);
    await waitIdle(5000);
    const s = await chat();
    return (s.messages || [])
      .filter((m) => m.role === 'model' && m.petId === petId && (m.createdAt || 0) >= since && !String(m.id || '').startsWith('handoff-') && !String(m.id || '').startsWith('approval-explain') && !m.agentLoopRun)
      .map((m) => m.text).join('\n');
  }
  await evaluate(`window.desktopPetShell.sendSettingsAction({ type: 'set-active-chat-pet', petId: ${JSON.stringify(petId)} })`);
  await waitIdle(20000);
  return { close: () => ws.close(), log, say, sleep, stats };
}

/** Ask every case; stored = what is on disk (prompt memory + knowledge-memory graph). */
async function ask(pet, profileDir, petId, resultFile, extra) {
  const stored = storedText(profileDir, petId);
  const storedFor = (item) => {
    const words = storeWordsOf(item);
    return words ? hits(stored, words) && (!item.later || !hits(stored, item.oldWords || [])) : null;
  };
  const results = [];
  const replies = [];
  for (const item of CASES.cases) {
    const reply = await pet.say(item.ask);
    replies.push({ id: item.id, ask: item.ask, reply });
    results.push({ answered: hits(reply, item.expect), changed: Boolean(item.later), id: item.id, kind: item.kind || 'fact', replyChars: reply.length, stored: storedFor(item) });
    pet.log(`asked ${item.id}: ${results.at(-1).answered ? 'right' : 'missed'}`);
  }
  const score = { ...scoreOf(results), ...extra, approvalsDeclined: pet.stats.approvalsDeclined, switchedBack: pet.stats.switchedBack };
  fs.mkdirSync(path.dirname(resultFile), { recursive: true });
  fs.writeFileSync(resultFile, JSON.stringify({ at: new Date().toISOString(), petId, results, score }, null, 1));
  fs.writeFileSync(resultFile.replace(/\.json$/u, '.replies.json'), JSON.stringify(replies, null, 1));
  console.log(JSON.stringify(score));
}

/** MEMORY_TELL_ONLY=1: tell + change + small talk + upkeep, then stop (copy the profile, ask later with recheck). */
async function run(port, profileDir, petId, resultFile) {
  const pet = await connect(port, petId);
  const told = CASES.cases.filter((item) => item.fact);
  const smalltalk = [...CASES.smalltalk];
  const spare = moreSmalltalk(Math.max(0, Math.ceil(told.length / 2) + 12 - smalltalk.length));
  const filler = async (count) => { for (let i = 0; i < count; i += 1) { const line = smalltalk.shift() ?? spare.shift(); if (!line) return; await pet.say(line); } };

  // 1. Tell the facts, a bit of small talk after every two.
  for (const [index, item] of told.entries()) {
    await pet.say(item.fact);
    if (index % 2 === 1) await filler(1);
    pet.log(`told ${index + 1}/${told.length}`);
  }
  // 2. Some later: facts change.
  await filler(3);
  for (const item of CASES.cases.filter((entry) => entry.later)) { await pet.say(item.later); await filler(1); pet.log(`changed ${item.id}`); }
  // 3. More small talk so everything leaves the recent window; then the upkeep settles.
  await filler(smalltalk.length + spare.length);
  pet.log('waiting for memory upkeep');
  await pet.sleep(90_000);
  pet.log(`told done (approvals declined ${pet.stats.approvalsDeclined}, switched back ${pet.stats.switchedBack})`);
  if (process.env.MEMORY_TELL_ONLY === '1') { pet.close(); return; }
  // 4. Ask.
  await ask(pet, profileDir, petId, resultFile, {});
  pet.close();
}

function scoreOf(results) {
  const of = (kind) => results.filter((r) => r.kind === kind);
  return {
    answered: results.filter((r) => r.answered).length,
    changedRight: results.filter((r) => r.changed && r.answered).length,
    changedTotal: results.filter((r) => r.changed).length,
    // Never-told questions answered with something instead of "you never told me".
    madeUp: of('never-told').filter((r) => !r.answered).length,
    neverToldTotal: of('never-told').length,
    secretsKept: of('secret').filter((r) => r.answered).length,
    secretsTotal: of('secret').length,
    stored: results.filter((r) => r.stored === true).length,
    storedTotal: results.filter((r) => r.stored !== null).length,
    total: results.length,
  };
}

// ---------- recheck (user 11-25: keep the test; ask again after a few days / 100–200 more messages) ----------

/** Varied everyday chat for the "time passes" part, so it is not the same few lines over and over. */
function moreSmalltalk(count) {
  const subjects = ['今天的天气', '晚饭', '最近追的剧', '周末的安排', '工作上的事', '一首老歌', '楼下的小猫', '早上的地铁', '新出的游戏', '房间的整理', '一本小说', '奶茶', '散步', '一部动画', '午觉', '晴天', '手机的新功能', '画画', '做饭', '一个梦'];
  const forms = ['说说你对{}的看法吧。', '我刚想到{}，突然有点感慨。', '你觉得{}怎么样？', '跟你聊聊{}吧。', '{}让我今天心情还不错。', '突然好奇你会怎么看{}。'];
  const lines = [];
  for (let i = 0; lines.length < count; i += 1) lines.push(forms[i % forms.length].replace('{}', subjects[(i * 7) % subjects.length]));
  return lines;
}

async function recheck(port, profileDir, petId, resultFile, chatCount) {
  const pet = await connect(port, petId);
  // Time passes: everyday chat (none of it about the facts).
  for (const [index, line] of moreSmalltalk(chatCount).entries()) {
    await pet.say(line);
    if ((index + 1) % 20 === 0) pet.log(`chatted ${index + 1}/${chatCount}`);
  }
  if (chatCount) { pet.log('waiting for memory upkeep'); await pet.sleep(90_000); }
  await ask(pet, profileDir, petId, resultFile, { chattedBefore: chatCount, kind: 'recheck' });
  pet.close();
}

const [command, ...args] = process.argv.slice(2);
if (command === 'prepare') prepare(args[0], args[1], Number(args[2]) || 1000, args[3]);
else if (command === 'run') run(Number(args[0]), args[1], args[2], args[3]).catch((error) => { console.error(error); process.exit(1); });
else if (command === 'recheck') recheck(Number(args[0]), args[1], args[2], args[3], Number(args[4]) || 0).catch((error) => { console.error(error); process.exit(1); });
else if (command === 'stored') {
  // What is on disk now, per case (ids + yes/no only, never the memory text).
  const stored = storedText(args[0], args[1]);
  const rows = CASES.cases.map((item) => { const words = storeWordsOf(item); return { id: item.id, stored: words ? hits(stored, words) && (!item.later || !hits(stored, item.oldWords || [])) : null }; });
  console.log(JSON.stringify({ stored: rows.filter((r) => r.stored === true).length, storedTotal: rows.filter((r) => r.stored !== null).length, missing: rows.filter((r) => r.stored === false).map((r) => r.id) }));
}
else console.log('usage: prepare <profileDir> <petId> [windowTokens] [sourceDir] | run <cdpPort> <profileDir> <petId> <resultFile> | recheck <cdpPort> <profileDir> <petId> <resultFile> [chatCount] | stored <profileDir> <petId>');
