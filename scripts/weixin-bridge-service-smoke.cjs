// WeChat (official ClawBot / iLink) bridge against a fake server: QR login with a verify code,
// receiving text, voice-as-text and an encrypted image, ignoring other users, replying with the
// latest context token, a second family login next to the owner's (each answers only its own
// person), the first version's single login carried over, keeping the cursor across restarts,
// and reporting an expired login.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWeixinBridgeService } = require('../electron/weixinBridgeService.cjs');
const { makeVoiceVideo } = require('../electron/weixinVoiceVideo.cjs');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'weixin-bridge-'));
const safeStorage = {
  decryptString: (buffer) => buffer.toString('utf8').replace(/^enc:/u, ''),
  encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
  getSelectedStorageBackend: () => 'dpapi',
  isEncryptionAvailable: () => true,
};
const imageKey = crypto.randomBytes(16);
const plainImage = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const cipher = crypto.createCipheriv('aes-128-ecb', imageKey, null);
const encryptedImage = Buffer.concat([cipher.update(plainImage), cipher.final()]);

// Each scan logs in a different person: the owner first, then mum.
const logins = [
  { bot_token: 'token-1', ilink_bot_id: 'bot1@im.bot', ilink_user_id: 'me@im.wechat' },
  { bot_token: 'token-2', ilink_bot_id: 'bot2@im.bot', ilink_user_id: 'mum@im.wechat' },
];
let qrStatuses = ['wait', 'scaned', 'need_verifycode', 'scaned', 'confirmed'];
const updatesByToken = { 'token-1': [], 'token-2': [] };
const sent = [];
// What the next sendmessage calls do: 'network' throws, 'refuse' answers ret != 0, anything else succeeds.
const sendPlan = [];
const uploads = [];
const seenRequests = [];
const json = (value) => ({ arrayBuffer: async () => new ArrayBuffer(0), ok: true, status: 200, text: async () => JSON.stringify(value) });
const fetchImpl = async (url, init = {}) => {
  const { pathname, searchParams } = new URL(url);
  const token = String(init.headers?.Authorization ?? '').replace('Bearer ', '');
  seenRequests.push({ body: typeof init.body === 'string' ? JSON.parse(init.body) : null, headers: init.headers ?? {}, path: pathname, query: Object.fromEntries(searchParams), token });
  if (pathname.endsWith('/get_bot_qrcode')) return json({ qrcode: 'qr-1', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/abc' });
  if (pathname.endsWith('/get_qrcode_status')) {
    const next = qrStatuses.shift();
    return json(next === 'confirmed' ? { ...logins.shift(), baseurl: 'https://ilinkai.weixin.qq.com', status: 'confirmed' } : { status: next });
  }
  if (pathname.endsWith('/getupdates')) {
    const batch = updatesByToken[token]?.shift();
    if (!batch) { await new Promise((resolve) => setTimeout(resolve, 30)); return json({ ret: 0, msgs: [], get_updates_buf: `cursor-${token}` }); }
    return json(batch);
  }
  if (pathname.endsWith('/sendmessage')) {
    const msg = JSON.parse(init.body).msg;
    const plan = sendPlan.shift();
    if (plan === 'network') throw new Error('fetch failed');
    if (plan === 'refuse') return json({ errmsg: 'context expired', ret: -2 });
    sent.push({ ...msg, token });
    return json({ ret: 0 });
  }
  if (pathname.endsWith('/getuploadurl')) return json({ upload_param: 'up-param' });
  if (pathname.endsWith('/c2c/upload')) {
    uploads.push({ bytes: init.body.length, filekey: searchParams.get('filekey') });
    return { headers: { get: (name) => (name === 'x-encrypted-param' ? 'down-param' : null) }, ok: true, status: 200, text: async () => '' };
  }
  if (url.startsWith('https://novac2c.cdn.weixin.qq.com/') && url.includes('down-fail')) throw new Error('fetch failed');
  if (url.startsWith('https://novac2c.cdn.weixin.qq.com/')) {
    return { arrayBuffer: async () => encryptedImage.buffer.slice(encryptedImage.byteOffset, encryptedImage.byteOffset + encryptedImage.byteLength), ok: true, status: 200 };
  }
  throw new Error(`unexpected ${url}`);
};
const events = [];
const madeVideos = [];
const makeVideo = async (wav, image) => { madeVideos.push({ image: image?.length ?? 0, wav: wav.length }); return Buffer.from('fake-mp4'); };
const until = async (check, label) => {
  for (let wait = 0; wait < 200; wait += 1) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 15)); }
  throw new Error(`timed out waiting for ${label}`);
};
const inbound = () => events.filter(([channel]) => channel === 'desktop-pet:weixin-message').map(([, payload]) => payload);
const readState = () => JSON.parse(fs.readFileSync(path.join(base, 'weixin-bridge.json'), 'utf8'));

(async () => {
  const service = createWeixinBridgeService({ emit: (channel, payload) => events.push([channel, payload]), fetchImpl, makeVideo, safeStorage, userDataPath: base });
  assert.deepEqual(service.start(), { error: '还没扫码登录。', ok: false });

  // The owner's QR login, with a verify code.
  assert.equal((await service.startLogin({ label: '我' })).qrContent, 'https://liteapp.weixin.qq.com/q/abc');
  await until(() => service.getStatus().login?.state === 'need-verify', 'verify prompt');
  assert.equal(service.submitVerifyCode('abc').ok, false, 'only digits');
  assert.equal(service.submitVerifyCode('2468').ok, true);
  updatesByToken['token-1'].push({ get_updates_buf: 'cursor-1', msgs: [
    { context_token: 'ctx-1', from_user_id: 'me@im.wechat', item_list: [{ text_item: { text: '你好呀' }, type: 1 }], message_type: 1 },
    { context_token: 'ctx-x', from_user_id: 'stranger@im.wechat', item_list: [{ text_item: { text: '陌生人' }, type: 1 }], message_type: 1 },
    { context_token: 'ctx-2', from_user_id: 'me@im.wechat', item_list: [{ type: 3, voice_item: { text: '这是语音转的字' } }, { image_item: { aeskey: imageKey.toString('hex'), media: { encrypt_query_param: 'p' } }, type: 2 }], message_type: 1 },
    { from_user_id: 'bot1@im.bot', item_list: [{ text_item: { text: '机器人自己发的' }, type: 1 }], message_type: 2 },
  ] });
  await until(() => inbound().length === 2, 'messages');
  assert.equal(seenRequests.find((request) => request.query.verify_code)?.query.verify_code, '2468', 'the verify code is sent with the next poll');
  assert.equal(service.getStatus().login, null, 'the QR is gone after the login');
  const saved = readState();
  assert.ok(saved.accounts[0].tokenCipher && !JSON.stringify(saved).includes('token-1'), 'the token is stored encrypted');
  assert.deepEqual([saved.accounts[0].label, saved.accounts[0].owner], ['我', true], 'the first login is the owner\'s');

  const [first, second] = inbound();
  assert.deepEqual(first, { accountId: 'bot1@im.bot', images: [], label: '我', owner: true, text: '你好呀', voice: false });
  assert.equal(second.text, '这是语音转的字');
  assert.equal(second.voice, true);
  assert.equal(second.images[0], `data:image/png;base64,${plainImage.toString('base64')}`, 'the image is decrypted');

  // Replies go to the person who scanned, with their latest context token (no id: the owner).
  assert.equal((await service.send(undefined, '收到啦')).ok, true);
  assert.deepEqual([sent[0].to_user_id, sent[0].context_token, sent[0].item_list[0].text_item.text, sent[0].message_type], ['me@im.wechat', 'ctx-2', '收到啦', 2]);
  const post = seenRequests.find((request) => request.path.endsWith('/sendmessage'));
  assert.equal(post.headers.Authorization, 'Bearer token-1');
  assert.equal(post.headers['iLink-App-Id'], 'bot');

  // Her voice goes as a short video (bots can't send voice bubbles); a sticker as an image item.
  // The video maker runs the real bundled ffmpeg on half a second of audio.
  const sampleRate = 24000;
  const pcm = Buffer.alloc(sampleRate);
  for (let i = 0; i < sampleRate / 2; i += 1) pcm.writeInt16LE(Math.round(Math.sin(i / 8) * 6000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  const wav = Buffer.concat([header, pcm]);
  const mp4 = await makeVoiceVideo(wav, null);
  assert.equal(mp4.subarray(4, 8).toString('ascii'), 'ftyp', 'an MP4 comes out');
  const voiceResult = await service.sendVoice(undefined, wav.toString('base64'), plainImage.toString('base64'));
  assert.equal(voiceResult.ok, true, voiceResult.error);
  assert.deepEqual(madeVideos.at(-1), { image: plainImage.length, wav: wav.length }, 'the audio and the picture reach the video maker');
  const videoItem = sent.at(-1).item_list[0];
  assert.equal(videoItem.type, 5);
  assert.deepEqual([videoItem.video_item.media.encrypt_query_param, videoItem.video_item.media.encrypt_type, videoItem.video_item.video_size], ['down-param', 1, 16]);
  assert.equal(Buffer.from(videoItem.video_item.media.aes_key, 'base64').toString('ascii').length, 32, 'the key is sent as base64 of its hex text');
  const imageResult = await service.sendImage(undefined, plainImage.toString('base64'));
  assert.equal(imageResult.ok, true, imageResult.error);
  assert.equal(sent.at(-1).item_list[0].type, 2);
  assert.equal(sent.at(-1).item_list[0].image_item.mid_size, 16, 'cipher size of an 8-byte image');
  assert.equal(uploads.length, 2);
  assert.equal(seenRequests.filter((request) => request.path.endsWith('/getuploadurl')).map((request) => request.body.media_type).join(','), '2,1');

  // Mum scans her own login next to the owner's; her messages carry her name, and replies on her
  // login go to her only.
  qrStatuses = ['wait', 'scaned', 'confirmed'];
  await service.startLogin({ label: '妈妈' });
  await until(() => service.getStatus().accounts.length === 2 && service.getStatus().accounts.every((account) => account.state === 'connected'), 'two logins');
  assert.deepEqual(service.getStatus().accounts.map((account) => [account.label, account.owner]), [['我', true], ['妈妈', false]]);
  updatesByToken['token-2'].push({ get_updates_buf: 'cursor-m', msgs: [
    { context_token: 'ctx-m', from_user_id: 'mum@im.wechat', item_list: [{ text_item: { text: '吃饭了吗' }, type: 1 }], message_type: 1 },
  ] });
  await until(() => inbound().length === 3, 'mum\'s message');
  assert.deepEqual(inbound()[2], { accountId: 'bot2@im.bot', images: [], label: '妈妈', owner: false, text: '吃饭了吗', voice: false });

  // A picture that cannot be downloaded (12-02: the CDN timed out behind a proxy) still arrives,
  // as a missed picture, even without any text — it used to vanish.
  updatesByToken['token-1'].push({ get_updates_buf: 'cursor-1b', msgs: [
    { context_token: 'ctx-3', from_user_id: 'me@im.wechat', item_list: [{ image_item: { aeskey: imageKey.toString('hex'), media: { encrypt_query_param: 'down-fail' } }, type: 2 }], message_type: 1 },
  ] });
  await until(() => inbound().length === 4, 'the missed picture');
  assert.deepEqual(inbound()[3], { accountId: 'bot1@im.bot', images: [], label: '我', missedImages: 1, owner: true, text: '', voice: false });
  assert.equal((await service.send('bot2@im.bot', '吃过啦')).ok, true);
  assert.deepEqual([sent.at(-1).to_user_id, sent.at(-1).context_token, sent.at(-1).token], ['mum@im.wechat', 'ctx-m', 'token-2']);
  assert.equal((await service.send('nobody', '?')).ok, false, 'an unknown login sends nothing');

  // Renaming and moving "me" to another login.
  assert.equal(service.updateAccount('bot2@im.bot', { label: '老妈' }).ok, true);
  assert.equal(readState().accounts.find((account) => account.botId === 'bot2@im.bot').label, '老妈');
  service.updateAccount('bot2@im.bot', { owner: true });
  assert.deepEqual(service.getStatus().accounts.map((account) => account.owner), [false, true], 'only one owner');
  service.updateAccount('bot1@im.bot', { owner: true });

  // A restart reuses both logins and their cursors.
  service.stop();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await until(() => readState().accounts.every((account) => account.syncBuf), 'cursors saved');
  const again = createWeixinBridgeService({ emit: (channel, payload) => events.push([channel, payload]), fetchImpl, makeVideo, safeStorage, userDataPath: base });
  assert.equal(again.start().ok, true, 'no new scan needed');
  await until(() => again.getStatus().accounts.filter((account) => account.state === 'connected').length === 2, 'both reconnected');

  // An expired login is reported on that login so the page can ask that person for a new scan.
  updatesByToken['token-2'].push({ errcode: -14, errmsg: 'session timeout', ret: -14 });
  await until(() => again.getStatus().accounts.find((account) => account.id === 'bot2@im.bot').state === 'expired', 'expired state');
  assert.equal(again.getStatus().accounts.find((account) => account.id === 'bot1@im.bot').state, 'connected', 'the others keep going');

  // Removing a login forgets it; the last one gone removes the file.
  again.removeAccount('bot2@im.bot');
  assert.deepEqual(readState().accounts.map((account) => account.botId), ['bot1@im.bot']);
  again.removeAccount('bot1@im.bot');
  assert.equal(fs.existsSync(path.join(base, 'weixin-bridge.json')), false, 'nothing kept after the last login is removed');
  again.stop();

  // The first version saved one login as the whole file: it comes back as the owner's.
  fs.writeFileSync(path.join(base, 'weixin-bridge.json'), JSON.stringify({ baseUrl: 'https://ilinkai.weixin.qq.com', botId: 'old@im.bot', syncBuf: 'c', tokenCipher: Buffer.from('enc:token-1').toString('base64'), userId: 'me@im.wechat' }));
  const migrated = createWeixinBridgeService({ emit: () => undefined, fetchImpl, makeVideo, safeStorage, userDataPath: base });
  assert.deepEqual(migrated.getStatus().accounts.map((account) => [account.id, account.label, account.owner]), [['old@im.bot', '我', true]]);

  // Sends to one person go out in order; a network failure is retried with the same client_id, a refusal is not (2026-11-09).
  {
    fs.writeFileSync(path.join(base, 'weixin-bridge.json'), JSON.stringify({ baseUrl: 'https://ilinkai.weixin.qq.com', botId: 'retry@im.bot', syncBuf: 'c', tokenCipher: Buffer.from('enc:token-1').toString('base64'), userId: 'me@im.wechat' }));
    const reliable = createWeixinBridgeService({ emit: () => undefined, fetchImpl, makeVideo, safeStorage, sendRetryDelaysMs: [5, 5], userDataPath: base });
    reliable.start();
    sent.length = 0;
    sendPlan.push('network', 'ok');
    const results = await Promise.all([reliable.send(undefined, '第一句'), reliable.send(undefined, '第二句')]);
    assert.deepEqual(results.map((result) => result.ok), [true, true]);
    assert.deepEqual(sent.map((msg) => msg.item_list[0].text_item.text), ['第一句', '第二句'], 'order kept although the first needed a retry');
    sent.length = 0;
    sendPlan.push('refuse');
    const refused = await reliable.send(undefined, '会被拒');
    assert.equal(refused.ok, false);
    assert.match(refused.error, /微信拒收/u);
    assert.equal(sent.length, 0, 'a refusal is not retried');
    sendPlan.push('network', 'network', 'network');
    const lost = await reliable.send(undefined, '网一直不通');
    assert.equal(lost.ok, false, 'gives up after the retries');
    sendPlan.length = 0;
    reliable.stop();
  }

  fs.rmSync(base, { force: true, recursive: true });
  console.log('weixin bridge service smoke passed');
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
