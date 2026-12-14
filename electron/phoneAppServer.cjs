// Our own phone app ("AI Pets Hub" for Android) connects to this PC over the home network.
//
// - Pairing: the settings page shows a QR code with a one-time token (5 minutes). The phone
//   creates a key pair in the Android Keystore (the private key never leaves the phone) and
//   sends its public key with a signature over the token. The PC keeps only public keys.
// - Every later request is signed by the phone's key over method, path, a counter that must
//   always grow, the time and a hash of the body, so a recorded request cannot be replayed.
// - PC → phone: a Server-Sent Events stream (/events). Phone → PC: signed POSTs.
// - No relay server: the phone reaches this PC directly (home Wi-Fi, later public IPv6).
//
// Messages that arrive here passed the key check, so they are marked `fromOwnerKey: true`
// (the owner's own key, see docs/idea-inbox/identity-roster-20261208.md).
//
// Sync (step 3): the PC has its own signing key too (its public half is in the QR code), so the
// phone can tell a reply really comes from this PC. /sync encrypts the personas and model keys to
// a one-time key the phone sends in its signed request (ECDH P-256 + HKDF + AES-256-GCM) and signs
// the answer with the PC key: nobody else on the network can read it or slip in a fake one.

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const STATE_FILE = 'phone-app-state.json';
const DEFAULT_PORT = 38720;
const PAIRING_TTL_MS = 5 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 256 * 1024;
const PING_MS = 25 * 1000;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 20;

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** What the PC signs for a /sync answer. Keep in sync with the phone app (src/pcSync.ts). */
function syncSignedText({ ciphertext, iv, pcEphemeralPublicKey, phoneEphemeralPublicKey, salt }) {
  return `aph-sync-v1\n${phoneEphemeralPublicKey}\n${pcEphemeralPublicKey}\n${salt}\n${iv}\n${sha256Hex(ciphertext)}`;
}

/** The exact text the phone signs for a request. Keep in sync with the phone app (src/pcLink.ts). */
function signedRequestText({ method, pathAndQuery, counter, time, body }) {
  return `${method.toUpperCase()}\n${pathAndQuery}\n${counter}\n${time}\n${sha256Hex(body ?? '')}`;
}

function parsePublicKey(spkiBase64) {
  const key = crypto.createPublicKey({ key: Buffer.from(String(spkiBase64), 'base64'), format: 'der', type: 'spki' });
  const details = key.asymmetricKeyDetails ?? {};
  if (key.asymmetricKeyType !== 'ec' || details.namedCurve !== 'prime256v1') {
    throw new Error('phone key must be EC P-256');
  }
  return key;
}

function verifySignature(publicKey, text, signatureBase64) {
  try {
    return crypto.verify('sha256', Buffer.from(text, 'utf8'), { dsaEncoding: 'der', key: publicKey }, Buffer.from(String(signatureBase64), 'base64'));
  } catch {
    return false;
  }
}

/** Addresses the phone can try: private IPv4 first, then global IPv6. */
function listHostAddresses(interfaces = os.networkInterfaces()) {
  const v4 = [];
  const v6 = [];
  for (const [name, entries] of Object.entries(interfaces ?? {})) {
    if (/vmware|virtualbox|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier/i.test(name)) continue;
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      if (entry.family === 'IPv4' || entry.family === 4) {
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address)) v4.push(entry.address);
      } else if (!/^(fe80|fc|fd|::1)/i.test(entry.address)) {
        v6.push(entry.address);
      }
    }
  }
  return [...v4, ...v6];
}

function createPhoneAppServer({
  userDataPath, log = () => undefined, emit = () => undefined, now = () => Date.now(), hostAddresses = listHostAddresses,
  safeStorage = null, getSyncBundle = null,
}) {
  const statePath = path.join(userDataPath, STATE_FILE);
  let state = null;
  let server = null;
  let listeningPort = 0;
  let lastError = '';
  let pairing = null; // { token, expiresAt }
  let saveTimer = null;
  const streams = new Map(); // deviceId -> Set<http.ServerResponse>
  const failures = new Map(); // remote address -> number[]

  function loadState() {
    if (state) return state;
    try {
      state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    } catch {
      state = {};
    }
    if (!state.pcId) state.pcId = base64url(crypto.randomBytes(9));
    if (!Number.isInteger(state.port)) state.port = DEFAULT_PORT;
    if (!Array.isArray(state.devices)) state.devices = [];
    state.enabled = state.enabled === true;
    return state;
  }

  // ---- the PC's own signing key ----
  let pcKey = null; // { privateKey, publicKeySpki }
  function protect(text) {
    if (safeStorage?.isEncryptionAvailable?.()) {
      return { ciphertext: safeStorage.encryptString(text).toString('base64'), protected: 1 };
    }
    return { plain: text };
  }
  function unprotect(value) {
    if (value?.protected === 1) return safeStorage.decryptString(Buffer.from(value.ciphertext, 'base64'));
    return value?.plain ?? '';
  }
  function getPcKey() {
    if (pcKey) return pcKey;
    const s = loadState();
    try {
      if (s.pcKey?.privateKey) {
        const privateKey = crypto.createPrivateKey(unprotect(s.pcKey.privateKey));
        pcKey = { privateKey, publicKeySpki: crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64') };
        return pcKey;
      }
    } catch (error) {
      log('pc key unreadable, making a new one', error instanceof Error ? error.message : String(error));
    }
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    s.pcKey = { privateKey: protect(pair.privateKey.export({ format: 'pem', type: 'pkcs8' })) };
    saveState(true);
    pcKey = { privateKey: pair.privateKey, publicKeySpki: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
    return pcKey;
  }
  /** Signature the phone checks with WebCrypto (raw r||s). */
  function pcSign(text) {
    return crypto.sign('sha256', Buffer.from(text, 'utf8'), { dsaEncoding: 'ieee-p1363', key: getPcKey().privateKey }).toString('base64');
  }

  function saveState(immediate = false) {
    const write = () => {
      saveTimer = null;
      try {
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        const tmp = `${statePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
        fs.renameSync(tmp, statePath);
      } catch (error) {
        log('save state failed', error instanceof Error ? error.message : String(error));
      }
    };
    if (immediate) {
      if (saveTimer) clearTimeout(saveTimer);
      write();
      return;
    }
    if (!saveTimer) saveTimer = setTimeout(write, 500);
  }

  function publicDevice(device) {
    return {
      connected: (streams.get(device.id)?.size ?? 0) > 0,
      id: device.id,
      keyLevel: device.keyLevel ?? 'unknown',
      lastSeenAt: device.lastSeenAt ?? 0,
      name: device.name,
      pairedAt: device.pairedAt,
      revoked: device.revoked === true,
    };
  }

  function snapshot() {
    const s = loadState();
    return {
      devices: s.devices.map(publicDevice),
      enabled: s.enabled,
      hosts: server ? hostAddresses() : [],
      lastError,
      pairingExpiresAt: pairing && pairing.expiresAt > now() ? pairing.expiresAt : 0,
      pcId: s.pcId,
      port: listeningPort || s.port,
      running: Boolean(server),
    };
  }

  function emitStatus() {
    emit('desktop-pet:phone-app-status-changed', snapshot());
  }

  function noteFailure(address) {
    const list = (failures.get(address) ?? []).filter((t) => now() - t < FAIL_WINDOW_MS);
    list.push(now());
    failures.set(address, list);
  }

  function isBlocked(address) {
    const list = (failures.get(address) ?? []).filter((t) => now() - t < FAIL_WINDOW_MS);
    failures.set(address, list);
    return list.length >= FAIL_LIMIT;
  }

  function send(res, status, body) {
    res.writeHead(status, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
    });
    res.end(JSON.stringify(body));
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          reject(new Error('body too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  /** Checks a signed request; returns the device or null. */
  function authenticate({ method, pathAndQuery, deviceId, counter, time, signature, body }) {
    const s = loadState();
    const device = s.devices.find((d) => d.id === deviceId && !d.revoked);
    if (!device) return { error: 'unknown-device' };
    const counterNumber = Number(counter);
    const timeNumber = Number(time);
    if (!Number.isSafeInteger(counterNumber) || counterNumber <= (device.lastCounter ?? 0)) return { error: 'replayed' };
    if (!Number.isFinite(timeNumber) || Math.abs(now() - timeNumber) > MAX_CLOCK_SKEW_MS) return { error: 'clock' };
    let key;
    try {
      key = parsePublicKey(device.publicKey);
    } catch {
      return { error: 'bad-key' };
    }
    const text = signedRequestText({ body, counter: counterNumber, method, pathAndQuery, time: timeNumber });
    if (!verifySignature(key, text, signature)) return { error: 'bad-signature' };
    device.lastCounter = counterNumber;
    device.lastSeenAt = now();
    saveState();
    return { device };
  }

  async function handlePair(req, res, remote) {
    const body = JSON.parse(await readBody(req) || '{}');
    const token = String(body.token ?? '');
    const valid = pairing && pairing.expiresAt > now()
      && token.length === pairing.token.length
      && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(pairing.token));
    if (!valid) {
      noteFailure(remote);
      return send(res, 403, { error: 'pairing-code-invalid-or-expired', ok: false });
    }
    let key;
    try {
      key = parsePublicKey(body.publicKey);
    } catch {
      return send(res, 400, { error: 'bad-key', ok: false });
    }
    // Proof that the phone holds the private key for this public key.
    if (!verifySignature(key, `pair\n${token}`, body.signature)) {
      noteFailure(remote);
      return send(res, 403, { error: 'bad-signature', ok: false });
    }
    pairing = null; // one-time
    const s = loadState();
    const device = {
      id: base64url(crypto.randomBytes(9)),
      keyLevel: ['strongbox', 'tee', 'software'].includes(body.keyLevel) ? body.keyLevel : 'unknown',
      lastCounter: 0,
      lastSeenAt: now(),
      name: String(body.deviceName ?? '手机').slice(0, 40) || '手机',
      pairedAt: now(),
      publicKey: String(body.publicKey),
      revoked: false,
    };
    s.devices.push(device);
    saveState(true);
    log('phone paired', { device: device.id, keyLevel: device.keyLevel });
    send(res, 200, { deviceId: device.id, ok: true, pcId: s.pcId, pcName: os.hostname(), pcPublicKey: getPcKey().publicKeySpki });
    emitStatus();
  }

  /** Personas and model keys, encrypted to the phone's one-time key and signed by the PC. */
  async function handleSync(res, device, body) {
    if (typeof getSyncBundle !== 'function') return send(res, 503, { error: 'sync-unavailable', ok: false });
    const payload = JSON.parse(body || '{}');
    const phonePublic = Buffer.from(String(payload.ephemeralPublicKey ?? ''), 'base64');
    if (phonePublic.length !== 65 || phonePublic[0] !== 4) return send(res, 400, { error: 'bad-ephemeral-key', ok: false });
    const bundle = await getSyncBundle();
    const ecdh = crypto.createECDH('prime256v1');
    const pcPublic = ecdh.generateKeys();
    const secret = ecdh.computeSecret(phonePublic);
    const salt = crypto.randomBytes(16);
    const key = Buffer.from(crypto.hkdfSync('sha256', secret, salt, Buffer.from('aph-sync-v1'), 32));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(bundle), 'utf8'), cipher.final(), cipher.getAuthTag()]);
    const parts = {
      ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'),
      pcEphemeralPublicKey: pcPublic.toString('base64'), salt: salt.toString('base64'),
    };
    const signature = pcSign(syncSignedText({ ...parts, phoneEphemeralPublicKey: payload.ephemeralPublicKey }));
    log('sync sent', { characters: Array.isArray(bundle?.characters) ? bundle.characters.length : 0, device: device.id });
    return send(res, 200, { ...parts, ok: true, signature });
  }

  function openEventStream(req, res, device) {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: hello\ndata: ${JSON.stringify({ pcName: os.hostname(), time: now() })}\n\n`);
    const set = streams.get(device.id) ?? new Set();
    set.add(res);
    streams.set(device.id, set);
    const ping = setInterval(() => res.write(`event: ping\ndata: ${now()}\n\n`), PING_MS);
    const close = () => {
      clearInterval(ping);
      set.delete(res);
      emitStatus();
    };
    req.on('close', close);
    res.on('error', close);
    emitStatus();
  }

  async function handle(req, res) {
    const remote = req.socket.remoteAddress ?? '';
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Headers': 'content-type, x-aph-device, x-aph-counter, x-aph-time, x-aph-sig',
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end();
    }
    if (isBlocked(remote)) return send(res, 429, { error: 'too-many-failures', ok: false });
    const url = new URL(req.url ?? '/', 'http://phone.local');

    if (req.method === 'POST' && url.pathname === '/pair') return handlePair(req, res, remote);

    // EventSource cannot set headers, so /events carries its signature in the query string.
    const fromQuery = url.pathname === '/events';
    const auth = fromQuery
      ? {
        counter: url.searchParams.get('counter'), deviceId: url.searchParams.get('device'),
        signature: url.searchParams.get('sig'), time: url.searchParams.get('time'),
      }
      : {
        counter: req.headers['x-aph-counter'], deviceId: req.headers['x-aph-device'],
        signature: req.headers['x-aph-sig'], time: req.headers['x-aph-time'],
      };
    let pathAndQuery = url.pathname;
    if (fromQuery) {
      const rest = new URLSearchParams(url.searchParams);
      rest.delete('sig');
      pathAndQuery = `${url.pathname}?${rest.toString()}`;
    }
    const body = req.method === 'POST' ? await readBody(req) : '';
    const result = authenticate({ ...auth, body, method: req.method ?? 'GET', pathAndQuery });
    if (!result.device) {
      noteFailure(remote);
      return send(res, 401, { error: result.error, ok: false });
    }
    const device = result.device;

    if (req.method === 'GET' && url.pathname === '/hello') {
      return send(res, 200, { deviceName: device.name, ok: true, pcId: loadState().pcId, pcName: os.hostname(), pcPublicKey: getPcKey().publicKeySpki });
    }
    if (req.method === 'POST' && url.pathname === '/sync') return handleSync(res, device, body);
    if (req.method === 'GET' && url.pathname === '/events') return openEventStream(req, res, device);
    if (req.method === 'POST' && url.pathname === '/message') {
      const payload = JSON.parse(body || '{}');
      const text = String(payload.text ?? '').slice(0, 8000);
      if (!text.trim()) return send(res, 400, { error: 'empty', ok: false });
      emit('desktop-pet:phone-app-message', {
        at: now(),
        clientId: String(payload.clientId ?? ''),
        deviceId: device.id,
        deviceName: device.name,
        fromOwnerKey: true,
        mode: payload.mode === 'group' ? 'group' : 'single',
        targetPetId: typeof payload.targetPetId === 'string' ? payload.targetPetId : '',
        text,
        wantsVoice: payload.wantsVoice === true,
      });
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not-found', ok: false });
  }

  function start() {
    const s = loadState();
    s.enabled = true;
    saveState(true);
    if (server) return Promise.resolve(snapshot());
    return new Promise((resolve) => {
      const instance = http.createServer((req, res) => {
        handle(req, res).catch((error) => {
          log('request failed', error instanceof Error ? error.message : String(error));
          if (!res.headersSent) send(res, 400, { error: 'bad-request', ok: false });
        });
      });
      instance.on('error', (error) => {
        lastError = error instanceof Error ? error.message : String(error);
        log('server error', lastError);
        server = null;
        emitStatus();
        resolve(snapshot());
      });
      // '::' listens on IPv6 and (dual-stack) IPv4 at once.
      instance.listen({ host: '::', ipv6Only: false, port: s.port }, () => {
        server = instance;
        listeningPort = instance.address().port;
        lastError = '';
        log('listening', { port: listeningPort });
        emitStatus();
        resolve(snapshot());
      });
    });
  }

  function stop({ keepEnabled = false } = {}) {
    const s = loadState();
    if (!keepEnabled) {
      s.enabled = false;
      saveState(true);
    }
    for (const set of streams.values()) for (const res of set) res.end();
    streams.clear();
    pairing = null;
    if (server) server.close();
    server = null;
    listeningPort = 0;
    emitStatus();
    return snapshot();
  }

  async function createPairing() {
    if (!server) await start();
    if (!server) throw new Error(lastError || '手机连接服务没能启动。');
    pairing = { expiresAt: now() + PAIRING_TTL_MS, token: base64url(crypto.randomBytes(18)) };
    const payload = JSON.stringify({
      app: 'ai-pets-hub', hosts: hostAddresses(), pcId: loadState().pcId, pcName: os.hostname(),
      pcPublicKey: getPcKey().publicKeySpki, port: listeningPort, token: pairing.token, v: 1,
    });
    let qrDataUrl = '';
    try {
      qrDataUrl = await require('qrcode').toDataURL(payload, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
    } catch (error) {
      log('qr failed', error instanceof Error ? error.message : String(error));
    }
    emitStatus();
    return { expiresAt: pairing.expiresAt, hosts: hostAddresses(), ok: true, payload, port: listeningPort, qrDataUrl };
  }

  function cancelPairing() {
    pairing = null;
    emitStatus();
    return snapshot();
  }

  function revokeDevice(deviceId) {
    const device = loadState().devices.find((d) => d.id === deviceId);
    if (!device) return { error: '没有这台手机。', ok: false };
    device.revoked = true;
    saveState(true);
    for (const res of streams.get(deviceId) ?? []) res.end();
    streams.delete(deviceId);
    log('phone revoked', { device: deviceId });
    emitStatus();
    return { ok: true };
  }

  function removeDevice(deviceId) {
    const s = loadState();
    const before = s.devices.length;
    s.devices = s.devices.filter((d) => d.id !== deviceId);
    if (s.devices.length === before) return { error: '没有这台手机。', ok: false };
    saveState(true);
    for (const res of streams.get(deviceId) ?? []) res.end();
    streams.delete(deviceId);
    emitStatus();
    return { ok: true };
  }

  /** Pushes an event to one phone, or to every connected phone when deviceId is empty. */
  function push(deviceId, event, data) {
    const targets = deviceId ? [streams.get(deviceId) ?? new Set()] : [...streams.values()];
    let delivered = 0;
    for (const set of targets) {
      for (const res of set) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data ?? null)}\n\n`);
        delivered += 1;
      }
    }
    return { delivered, ok: delivered > 0 };
  }

  function autoStart() {
    if (loadState().enabled) return start();
    return Promise.resolve(snapshot());
  }

  return {
    autoStart, cancelPairing, createPairing, getStatus: snapshot, push, removeDevice, revokeDevice, start,
    stop: () => stop(), stopForQuit: () => stop({ keepEnabled: true }),
  };
}

function registerPhoneAppIpcHandlers({ ipcMain, service, log = () => undefined }) {
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (_event, request) => {
      try {
        return await handler(request ?? {});
      } catch (error) {
        log(`failed ${channel}`, error instanceof Error ? error.message : String(error));
        return { error: error instanceof Error ? error.message : '手机连接出错了。', ok: false };
      }
    });
  };
  handle('desktop-pet:phone-app-status', async () => service.getStatus());
  handle('desktop-pet:phone-app-start', async () => service.start());
  handle('desktop-pet:phone-app-stop', async () => service.stop());
  handle('desktop-pet:phone-app-create-pairing', async () => service.createPairing());
  handle('desktop-pet:phone-app-cancel-pairing', async () => service.cancelPairing());
  handle('desktop-pet:phone-app-revoke-device', async ({ deviceId }) => service.revokeDevice(String(deviceId ?? '')));
  handle('desktop-pet:phone-app-remove-device', async ({ deviceId }) => service.removeDevice(String(deviceId ?? '')));
  handle('desktop-pet:phone-app-push', async ({ deviceId, event, data }) => service.push(String(deviceId ?? ''), String(event ?? 'message'), data));
}

module.exports = { createPhoneAppServer, listHostAddresses, registerPhoneAppIpcHandlers, signedRequestText, syncSignedText };
