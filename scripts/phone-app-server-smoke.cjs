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
  assert.equal(emitted.some((e) => e.channel === 'desktop-pet:phone-app-message'), false, 'kept until the chat window listens');
  server.markChatReady();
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

  // 12-21: one connection per phone, a repeated post counts once, replies survive a gap.
  let counter = 100;
  const post = async (payload) => {
    const text = JSON.stringify(payload);
    counter += 1;
    return request(port, 'POST', '/message', { body: text, headers: signedHeaders(key, deviceId, counter, 'POST', '/message', text) });
  };
  const openEvents = () => new Promise((resolve, reject) => {
    counter += 1;
    const at = Date.now();
    const q = new URLSearchParams({ counter: String(counter), device: deviceId, time: String(at) });
    q.set('sig', sign(key.privateKey, signedRequestText({ body: '', counter, method: 'GET', pathAndQuery: `/events?${q}`, time: at })));
    const stream = { closed: false, text: '' };
    stream.req = http.get({ host: '127.0.0.1', path: `/events?${q}`, port }, (res) => {
      res.on('data', (chunk) => { stream.text += chunk; if (stream.text.includes('event: hello')) resolve(stream); });
      res.on('end', () => { stream.closed = true; });
      res.on('error', () => undefined);
    });
    stream.req.on('error', (error) => { if (!stream.text) reject(error); });
  });
  const pause = () => new Promise((resolve) => { setTimeout(resolve, 80); });
  const count = (stream, word) => stream.text.split(word).length - 1;
  await pause();
  assert.deepEqual(server.push(deviceId, 'reply', { messageId: 'gap', text: '断线时说的' }), { delivered: 0, ok: false, queued: true });
  assert.equal(server.push(deviceId, 'voice', { index: 1 }).queued, undefined, 'voice is not kept');
  assert.equal(server.push('nobody', 'reply', {}).queued, undefined, 'only for paired phones');
  const first = await openEvents();
  await pause();
  assert.equal(count(first, '"gap"'), 1, 'sent when the phone is back');
  const second = await openEvents();
  await pause();
  assert.equal(first.closed, true, 'the older connection is closed');
  assert.equal(server.push(deviceId, 'reply', { messageId: 'once', text: '一次' }).delivered, 1);
  await pause();
  assert.equal(count(first, '"once"') + count(second, '"once"'), 1);
  const before = emitted.filter((e) => e.channel === 'desktop-pet:phone-app-message').length;
  assert.equal((await post({ alsoOnPc: false, clientId: 'same', text: '在吗' })).body.duplicate, undefined);
  assert.equal((await post({ alsoOnPc: false, clientId: 'same', text: '在吗' })).body.duplicate, true);
  const inbound = emitted.filter((e) => e.channel === 'desktop-pet:phone-app-message').slice(before);
  assert.equal(inbound.length, 1, 'answered once');
  assert.equal(inbound[0].payload.alsoOnPc, false);
  // An app that knows ids gets the last replies again, in case the connection had silently died.
  server.push(deviceId, 'reply', { messageId: 'recent', text: '刚说的' });
  server.push(deviceId, 'activity', { kind: 'tool', label: '启动记事本' });
  const third = await openEvents();
  await pause();
  assert.equal(count(third, '"recent"'), 1);
  assert.ok(third.text.indexOf('"once"') < third.text.indexOf('"recent"'), 'in the old order');
  assert.equal(count(third, '启动记事本'), 1, 'what she is doing now');
  third.req.destroy();

  // Files and pictures: signed pieces, then the message that carries them.
  const postTo = (where, body) => {
    counter += 1;
    const json = JSON.stringify(body);
    return request(port, 'POST', where, { body: json, headers: signedHeaders(key, deviceId, counter, 'POST', where, json) });
  };
  const messages = () => emitted.filter((e) => e.channel === 'desktop-pet:phone-app-message');
  const bytes = crypto.randomBytes(1_500_000);
  const piece = (index) => bytes.subarray(index * 1_000_000, (index + 1) * 1_000_000).toString('base64');
  const file = { kind: 'file', mimeType: 'application/pdf', name: '..\\..\\报告?.pdf', size: bytes.length, uploadId: 'upload-1' };
  assert.deepEqual((await postTo('/file', { ...file, data: piece(1), index: 1 })).body, { next: 0, ok: true }, 'unknown upload starts at 0');
  assert.deepEqual((await postTo('/file', { ...file, data: piece(0), index: 0 })).body, { done: false, next: 1, ok: true });
  assert.equal((await postTo('/file', { ...file, data: piece(0), index: 0 })).body.next, 1, 'the same piece twice counts once');
  const total = messages().length;
  assert.equal((await postTo('/message', { clientId: 'f1', text: '看', uploads: ['upload-1'] })).body.error, 'files-missing', 'not before it is complete');
  assert.equal((await postTo('/file', { ...file, data: piece(1), index: 1 })).body.done, true);
  assert.equal((await postTo('/file', { data: 'iVBORw0KGgo=', index: 0, kind: 'image', mimeType: 'image/png', name: 'a.png', size: 8, uploadId: 'upload-2' })).body.done, true);
  assert.equal((await postTo('/message', { clientId: 'f1', text: '', uploads: ['upload-1', 'upload-2'] })).body.ok, true, 'files without words');
  assert.equal(messages().length, total + 1);
  const carried = messages().at(-1).payload;
  assert.deepEqual(carried.images, ['data:image/png;base64,iVBORw0KGgo=']);
  assert.equal(path.dirname(carried.files[0].path), path.join(dir, 'phone-files'), 'stays in its folder');
  assert.ok(fs.readFileSync(carried.files[0].path).equals(bytes));
  assert.equal((await postTo('/message', { clientId: 'f1', text: '', uploads: ['upload-1', 'upload-2'] })).body.duplicate, true);
  await postTo('/file', { ...file, data: 'AAAA', index: 0, size: 3, uploadId: 'upload-3' });
  await postTo('/message', { clientId: 'f2', text: 'x', uploads: ['upload-3'] });
  assert.notEqual(messages().at(-1).payload.files[0].path, carried.files[0].path, 'never over an earlier file');
  assert.equal((await postTo('/file', { ...file, data: 'AAAA', index: 0, size: 200 * 1024 * 1024, uploadId: 'upload-4' })).body.error, 'too-large');
  assert.equal(fs.readdirSync(path.join(dir, 'phone-uploads')).length, 0, 'nothing left behind');
  assert.equal((await request(port, 'POST', '/file', { body: JSON.stringify({ ...file, data: 'AAAA', index: 0 }) })).status, 401, 'unsigned is refused');

  // Revoked: refused from then on.
  assert.equal(server.revokeDevice(deviceId).ok, true);
  r = await request(port, 'GET', '/hello', { headers: signedHeaders(key, deviceId, 900, 'GET', '/hello') });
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
