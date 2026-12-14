// What the phone app keeps a copy of, so she is still herself when the phone cannot reach this PC
// (step 3 of docs/idea-inbox/phone-app-v1-plan-20261208.md): every enabled character's name,
// avatar and persona, and the chat model each one talks with (her own saved profile, else the
// global model) with its key. Built in the main process from the decrypted config; it leaves this
// PC only encrypted to the paired phone (phoneAppServer.cjs /sync). The PC stays the authority.

const PRIMARY_ID = 'primary';
const MAX_AVATAR_DATA_URL = 200_000;

/** The full chat-completions URL for an OpenAI-compatible endpoint (same rule as modelRequestService). */
function chatCompletionsUrl(value) {
  const url = new URL(String(value || '').trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid-endpoint');
  const pathname = url.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) return url.href;
  url.pathname = /\/responses$/i.test(pathname)
    ? pathname.replace(/\/responses$/i, '') + '/chat/completions'
    : pathname ? pathname + '/chat/completions' : '/v1/chat/completions';
  return url.href;
}

function describeModel(source, name) {
  if (!source) return null;
  if (source.llmProvider === 'gemini') {
    return { name: name || source.llmModel || 'Gemini', supported: false, reason: '手机版暂时只支持 OpenAI 兼容接口，Gemini 要连着电脑用。' };
  }
  const apiKey = typeof source.apiKey === 'string' ? source.apiKey : typeof source.customApiKey === 'string' ? source.customApiKey : '';
  const model = String(source.customModelName || '').trim();
  let endpoint = '';
  try {
    endpoint = chatCompletionsUrl(source.customApiUrl);
  } catch {
    return { name: name || model, supported: false, reason: '电脑上的接口地址不完整。' };
  }
  if (!model || !apiKey || apiKey.startsWith('desktop-pet-credential:')) {
    return { name: name || model, supported: false, reason: '电脑上这个模型还没填好（模型名或 Key）。' };
  }
  return { apiKey, endpoint, model, name: name || model, supported: true };
}

function personaOf(personality) {
  const p = personality && typeof personality === 'object' ? personality : {};
  const preset = p.dialogueCompletionPresetEnabled !== false && typeof p.dialogueCompletionPreset === 'string' ? p.dialogueCompletionPreset.trim() : '';
  return [String(p.systemInstruction || '').trim(), preset].filter(Boolean).join('\n\n');
}

function avatarOf(personality) {
  const avatar = String(personality?.chatAvatarUrl || '');
  return avatar.startsWith('data:image/') && avatar.length <= MAX_AVATAR_DATA_URL ? avatar : '';
}

/** Builds the bundle from a decrypted config (persistedConfigStore.load({ includeModelSecrets: true })).
 *  `offline` is the renderer's buildPhoneOfflineContext (stable prompt parts, memories, knowledge). */
function buildPhoneSyncBundle(config, now = Date.now(), offline = null) {
  const settings = config?.settings ?? {};
  const profiles = Array.isArray(settings.apiProfiles) ? settings.apiProfiles.filter((item) => item && typeof item === 'object') : [];
  const petProfiles = settings.petApiProfiles && typeof settings.petApiProfiles === 'object' ? settings.petApiProfiles : {};
  const globalModel = describeModel(settings, '全局模型');

  const slots = [
    { enabled: config?.primaryPetEnabled !== false, id: PRIMARY_ID, personality: config?.personality },
    ...(Array.isArray(config?.companionPets) ? config.companionPets : []).map((pet) => ({ enabled: pet?.enabled !== false, id: pet?.id, personality: pet?.personality })),
  ].filter((slot) => slot.enabled && typeof slot.id === 'string' && slot.id);

  const contextById = new Map((Array.isArray(offline?.characters) ? offline.characters : []).map((item) => [item.id, item]));
  const characters = slots.map((slot) => {
    const context = contextById.get(slot.id) ?? null;
    const profileId = typeof petProfiles[slot.id] === 'string' ? petProfiles[slot.id] : '';
    const profile = profileId ? profiles.find((item) => item.id === profileId) : null;
    return {
      avatar: avatarOf(slot.personality),
      greeting: String(slot.personality?.greeting || ''),
      id: slot.id,
      // Her own saved profile, else the global model (same as settingsForPet on the PC).
      model: profile ? describeModel(profile, profile.name) : null,
      name: String(slot.personality?.name || '') || slot.id,
      persona: personaOf(slot.personality),
      // v2: the same stable prompt the PC uses, example dialogue and formatted memories.
      ...(context ? {
        autoMemory: String(context.autoMemory || ''), beginDialogs: Array.isArray(context.beginDialogs) ? context.beginDialogs : [],
        chatMemory: String(context.chatMemory || ''), hasAutoMemoryItems: context.hasAutoMemoryItems === true,
        roleMemory: String(context.roleMemory || ''), stableInstruction: String(context.stableInstruction || ''),
        summary: String(context.summary || ''),
        requestParams: context.requestParams && typeof context.requestParams === 'object' ? context.requestParams : {},
        innerNote: String(context.innerNote || ''),
      } : {}),
    };
  });
  return {
    characters, globalModel, syncedAt: now, v: 1,
    ...(offline ? {
      globalKnowledge: String(offline.globalKnowledge || ''), memoryDepth: Number(offline.memoryDepth) || 8192,
      reminder: String(offline.reminder || ''), sharedUserMemory: String(offline.sharedUserMemory || ''),
      timeAwareness: offline.timeAwareness === true,
    } : {}),
  };
}

/**
 * Asks the pet window for the offline context (personas and memories live in its config) and
 * waits for the answer; null after the timeout, so a sync still works with the basics.
 */
function createOfflineContextRequester({ ipcMain, emit, timeoutMs = 8000 }) {
  const pending = new Map();
  ipcMain.handle('desktop-pet:phone-app-context-response', (_event, payload) => {
    const resolve = pending.get(payload?.requestId);
    if (resolve) { pending.delete(payload.requestId); resolve(payload.context ?? null); }
    return { ok: Boolean(resolve) };
  });
  return () => new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pending.set(requestId, resolve);
    emit('desktop-pet:phone-app-context-request', { requestId });
    setTimeout(() => { if (pending.delete(requestId)) resolve(null); }, timeoutMs);
  });
}

module.exports = { buildPhoneSyncBundle, chatCompletionsUrl, createOfflineContextRequester };
