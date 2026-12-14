// Smoke: electron/phoneAppServer.cjs pairs a phone, accepts only correctly signed requests,
// rejects replays / wrong keys / revoked phones, and pushes events over SSE.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createPhoneAppServer, signedRequestText, syncSignedText } = require('../electron/phoneAppServer.cjs');
const { buildPhoneSyncBundle } = require('../electron/phoneAppSyncBundle.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-app-smoke-'));
fs.writeFileSync(path.join(dir, 'phone-app-state.json'), JSON.stringify({ port: 0 }));
const emitted = [];
// A made-up config (no real data): one character with her own profile, one on the global model.
const fakeConfig = {
  companionPets: [{ enabled: true, id: 'companion-pet-2', personality: { chatAvatarUrl: '', name: '乙', systemInstruction: '设定乙' } },
    { enabled: false, id: 'companion-pet-3', personality: { name: '丙' } }],
  personality: { chatAvatarUrl: 'data:image/png;base64,AAAA', dialogueCompletionPreset: '规则', name: '甲', systemInstruction: '设定甲' },
  settings: {
    apiProfiles: [{ apiKey: 'sk-own', customApiUrl: 'https://own.example.com/v1', customModelName: 'own-model', id: 'p1', llmProvider: 'openai', name: '她自己的' }],
    customApiKey: 'sk-global', customApiUrl: 'https://global.example.com', customModelName: 'global-model', llmProvider: 'openai',
    petApiProfiles: { primary: 'p1' },
  },
};
const server = createPhoneAppServer({
  emit: (channel, payload) => emitted.push({ channel, payload }),
  getSyncBundle: async () => buildPhoneSyncBundle(fakeConfig, 1),
  hostAddresses: () => ['127.0.0.1'],
  userDataPath: dir,
});

function request(port, method, pathAndQuery, { body = '', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ headers: { 'content-type': 'application/json', ...headers }, host: '127.0.0.1', method, path: pathAndQuery, port }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ body: data ? JSON.parse(data) : null, status: res.statusCode }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function phoneKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privateKey, spki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}

function sign(privateKey, text) {
  return crypto.sign('sha256', Buffer.from(text), { dsaEncoding: 'der', key: privateKey }).toString('base64');
}

function signedHeaders(key, deviceId, counter, method, pathAndQuery, body = '', time = Date.now()) {
  return {
    'x-aph-counter': String(counter), 'x-aph-device': deviceId, 'x-aph-time': String(time),
    'x-aph-sig': sign(key.privateKey, signedRequestText({ body, counter, method, pathAndQuery, time })),
  };
}

(async () => {
  const pairing = await server.createPairing();
  const port = server.getStatus().port;
  assert.ok(port > 0, 'server listens');
  const { token } = JSON.parse(pairing.payload);
  assert.ok(pairing.qrDataUrl.startsWith('data:image/png'), 'QR code made');

  const key = phoneKey();
  // Wrong token and a signature from another key are refused.
  let r = await request(port, 'POST', '/pair', { body: JSON.stringify({ publicKey: key.spki, signature: sign(key.privateKey, 'pair\nnope'), token: 'nope' }) });
  assert.equal(r.status, 403);
  const other = phoneKey();
  r = await request(port, 'POST', '/pair', { body: JSON.stringify({ publicKey: key.spki, signature: sign(other.privateKey, `pair\n${token}`), token }) });
  assert.equal(r.status, 403, 'must prove it holds the key');

  r = await request(port, 'POST', '/pair', { body: JSON.stringify({ deviceName: '测试手机', keyLevel: 'tee', publicKey: key.spki, signature: sign(key.privateKey, `pair\n${token}`), token }) });
  assert.equal(r.status, 200);
  const deviceId = r.body.deviceId;
  r = await request(port, 'POST', '/pair', { body: JSON.stringify({ publicKey: key.spki, signature: sign(key.privateKey, `pair\n${token}`), token }) });
  assert.equal(r.status, 403, 'pairing code is one-time');

  r = await request(port, 'GET', '/hello', { headers: signedHeaders(key, deviceId, 1, 'GET', '/hello') });
  assert.equal(r.status, 200);
  assert.equal(r.body.deviceName, '测试手机');

  // Replay of counter 1, a lower counter, a stale clock and another key are refused.
  r = await request(port, 'GET', '/hello', { headers: signedHeaders(key, deviceId, 1, 'GET', '/hello') });
  assert.equal(r.status, 401);
  r = await request(port, 'GET', '/hello', { headers: signedHeaders(key, deviceId, 5, 'GET', '/hello', '', Date.now() - 60 * 60 * 1000) });
  assert.equal(r.status, 401);
  r = await request(port, 'GET', '/hello', { headers: signedHeaders(other, deviceId, 6, 'GET', '/hello') });
  assert.equal(r.status, 401);

  // A message: the body is covered by the signature, so changing it breaks the check.
  const body = JSON.stringify({ clientId: 'c1', text: '你好' });
  const headers = signedHeaders(key, deviceId, 7, 'POST', '/message', body);
  r = await request(port, 'POST', '/message', { body: JSON.stringify({ clientId: 'c1', text: '改过的' }), headers });
  assert.equal(r.status, 401, 'tampered body');
  r = await request(port, 'POST', '/message', { body, headers: signedHeaders(key, deviceId, 8, 'POST', '/message', body) });
  assert.equal(r.status, 200);
  const message = emitted.find((e) => e.channel === 'desktop-pet:phone-app-message')?.payload;
  assert.equal(message.text, '你好');
  assert.equal(message.fromOwnerKey, true);

  // SSE: signed in the query string; a pushed event arrives.
  const time = Date.now();
  const query = new URLSearchParams({ counter: '9', device: deviceId, time: String(time) });
  const sig = sign(key.privateKey, signedRequestText({ body: '', counter: 9, method: 'GET', pathAndQuery: `/events?${query}`, time }));
  query.set('sig', sig);
  const received = await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', path: `/events?${query}`, port }, (res) => {
      assert.equal(res.statusCode, 200);
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
        if (text.includes('event: hello') && !text.includes('event: notice')) server.push(deviceId, 'notice', { text: '测试' });
        if (text.includes('event: notice')) { req.destroy(); resolve(text); }
      });
    });
    req.on('error', reject);
  });
  assert.match(received, /"text":"测试"/);

  // Sync: encrypted to the phone's one-time key, signed by the PC key from the pairing.
  const pcPublicKey = crypto.createPublicKey({ format: 'der', key: Buffer.from(JSON.parse(pairing.payload).pcPublicKey, 'base64'), type: 'spki' });
  const phoneEcdh = crypto.createECDH('prime256v1');
  const phoneEphemeral = phoneEcdh.generateKeys().toString('base64');
  const syncBody = JSON.stringify({ ephemeralPublicKey: phoneEphemeral });
  r = await request(port, 'POST', '/sync', { body: syncBody, headers: signedHeaders(key, deviceId, 30, 'POST', '/sync', syncBody) });
  assert.equal(r.status, 200);
  const signedText = syncSignedText({ ...r.body, phoneEphemeralPublicKey: phoneEphemeral });
  assert.ok(crypto.verify('sha256', Buffer.from(signedText), { dsaEncoding: 'ieee-p1363', key: pcPublicKey }, Buffer.from(r.body.signature, 'base64')), 'signed by the PC key');
  const secret = phoneEcdh.computeSecret(Buffer.from(r.body.pcEphemeralPublicKey, 'base64'));
  const aesKey = Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.from(r.body.salt, 'base64'), Buffer.from('aph-sync-v1'), 32));
  const sealed = Buffer.from(r.body.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(r.body.iv, 'base64'));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const bundle = JSON.parse(Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]).toString('utf8'));
  assert.equal(bundle.characters.length, 2, 'disabled character left out');
  assert.equal(bundle.characters[0].persona, '设定甲' + String.fromCharCode(10, 10) + '规则');
  assert.equal(bundle.characters[0].model.apiKey, 'sk-own');
  assert.equal(bundle.characters[0].model.endpoint, 'https://own.example.com/v1/chat/completions');
  assert.equal(bundle.characters[1].model, null, 'no own profile: the global model');
  assert.equal(bundle.globalModel.endpoint, 'https://global.example.com/v1/chat/completions');
  assert.equal(JSON.stringify(r.body).includes('sk-'), false, 'keys never in the clear');

  // Revoked: refused from then on.
  assert.equal(server.revokeDevice(deviceId).ok, true);
  r = await request(port, 'GET', '/hello', { headers: signedHeaders(key, deviceId, 20, 'GET', '/hello') });
  assert.equal(r.status, 401);

  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'phone-app-state.json'), 'utf8'));
  assert.equal(JSON.stringify(saved.devices).includes('PRIVATE'), false, 'only public keys of phones are stored');
  server.stop();
  fs.rmSync(dir, { force: true, recursive: true });
  console.log('phone-app-server-smoke: ok');
})().catch((error) => {
  console.error(error);
  server.stop();
  process.exit(1);
});
