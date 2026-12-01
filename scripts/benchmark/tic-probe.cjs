#!/usr/bin/env node
// Counts model tics (2026-11-25, learned from Albion's notes 03: measure first, then fix).
//
//   node scripts/benchmark/tic-probe.cjs <cdp-port> [characters=3]
//
// Run against a TEST copy of the app (separate Vite port + copied profile, started with
// --remote-debugging-port). It sends 10 fixed everyday messages to the first N enabled characters,
// each with no history, no tools and no web search, straight to the model: nothing is posted to
// the chat and no memory is written. It also measures self-copying in the chat history already
// there. Only numbers are printed, never what the characters said (persona data stays unread).

const port = Number(process.argv[2]);
const characters = Number(process.argv[3] ?? 3);
if (!port) { console.error('usage: node scripts/benchmark/tic-probe.cjs <cdp-port> [characters]'); process.exit(1); }

/** Runs inside the pet window (sent as its source text). */
async function probe(count) {
  try {
    const { loadPersistedPetConfig } = await import('/src/persistentPetConfig.ts');
    const { getDesktopPetSlots } = await import('/src/multiPetRoster.ts');
    const { getPetResponseStrict } = await import('/src/services/geminiService.ts');
    const { desktopPetChatStore } = await import('/src/chatStore.ts');
    const T = await import('/src/components/chat/replyTicCleanup.ts');
    const loaded = loadPersistedPetConfig();
    const config = loaded?.config ?? loaded;
    const prompts = ['我回来了', '今天好累啊', '你在干嘛呢', '晚饭吃什么好', '我刚打完一把游戏，输了', '明天要早起开会', '你觉得我该不该换个工作', '外面下雨了', '我有点无聊', '帮我想个周末的安排'];
    const checks = {
      aside: /[（(][^（）()]{1,40}[）)]/u,
      dash2: /——[^—]*——/u,
      ellipsis2: /(…|\.\.\.)[^…]*(…|\.\.\.)/u,
      markdown: /\*\*|^#{1,3}\s|^\s*[-*]\s/mu,
      metaphor: /像[^，。！？]{1,14}一样|仿佛|宛如|好似/u,
      notAisB: /不是[^，。！？]{1,14}[，,]\s*(而)?是/u,
      pledge: /收下|认下|接住|我记下了|记着呢|这句我/u,
    };
    const slots = getDesktopPetSlots(config).filter((slot) => slot.enabled).slice(0, count);
    const fresh = [];
    for (const slot of slots) {
      const row = { chars: 0, echo: 0, errors: 0, n: 0, selfName: 0, slot: slot.slotNumber };
      for (const key of Object.keys(checks)) row[key] = 0;
      for (const prompt of prompts) {
        let reply = '';
        try {
          reply = await getPetResponseStrict([], prompt, slot.personality, { ...config.settings, webSearchEnabled: false }, 'block', [], AbortSignal.timeout(60000));
        } catch {
          row.errors += 1;
          continue;
        }
        row.n += 1;
        row.chars += reply.length;
        for (const [key, pattern] of Object.entries(checks)) if (pattern.test(reply)) row[key] += 1;
        if (slot.personality.name && reply.includes(slot.personality.name)) row.selfName += 1;
        if (reply.slice(0, 40).includes(prompt.slice(0, 4))) row.echo += 1;
      }
      row.avgChars = row.n ? Math.round(row.chars / row.n) : 0;
      delete row.chars;
      // Bracket asides that the persona itself uses are her style, not a tic.
      row.asidesInPersona = (JSON.stringify(slot.personality).match(/[（(][^（）()]{1,40}[）)]/gu) || []).length;
      fresh.push(row);
    }
    const messages = desktopPetChatStore.getState().messages;
    const history = [...new Set(messages.map((message) => message.petId))].flatMap((petId) => {
      const replies = messages.filter((message) => message.role === 'model' && message.petId === petId && typeof message.text === 'string').map((message) => message.text);
      if (replies.length < 10) return [];
      const keys = replies.map(T.ticKey);
      const cleaned = [];
      let copied = 0;
      let clauses = 0;
      let wouldDrop = 0;
      replies.forEach((reply, index) => {
        const parts = T.replyClauseKeys(reply);
        clauses += parts.length;
        copied += parts.filter((part) => part.length >= 8 && keys.slice(Math.max(0, index - 20), index).filter((text) => text.includes(part)).length >= 2).length;
        const result = T.cleanReplyTics(reply, { earlierReplies: cleaned, persona: '' });
        wouldDrop += result.repeatDropped + result.pledgeDropped;
        cleaned.push(result.text);
      });
      return [{ clauses, copiedClauses: copied, guardWouldDrop: wouldDrop, pet: String(petId).slice(0, 14), replies: replies.length }];
    });
    return { fresh, history, model: config.settings.customModelName || config.settings.llmModel };
  } catch (error) {
    return `ERR ${String(error).slice(0, 300)}`;
  }
}

(async () => {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((target) => target.type === 'page' && target.url.endsWith('?desktop=1'));
  if (!page) {
    console.error('no pet window on that port');
    process.exit(1);
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== 1) return;
    console.log(JSON.stringify(message.result?.result?.value ?? message.result, null, 1));
    process.exit(0);
  });
  const expression = `(${probe.toString()})(${characters})`;
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, expression, returnByValue: true } }));
  setTimeout(() => {
    console.error('timed out');
    process.exit(1);
  }, 20 * 60_000);
})();
