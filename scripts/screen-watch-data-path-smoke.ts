// 12-12 outside review: the screen-watch switch says where each picture goes, from the user's
// vision settings (this machine / home network vs. a cloud service).
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG } from '../src/constants';
import { describeScreenWatchDataPath, isLocalNetworkHost, resolveScreenWatchDataPath } from '../src/life-companion/screen-watch/screenWatchDataPath';
import type { PetConfig } from '../src/types';

const base = DEFAULT_CONFIG.settings;
const withSettings = (patch: Partial<PetConfig['settings']>) => ({ ...base, ...patch }) as PetConfig['settings'];

for (const host of ['localhost', '127.0.0.1', '192.168.1.20', '10.0.0.5', '172.20.3.4', 'nas.local', '::1']) assert.ok(isLocalNetworkHost(host), host);
for (const host of ['api.openai.com', '8.8.8.8', '172.40.1.1', 'example.com']) assert.ok(!isLocalNetworkHost(host), host);

assert.equal(resolveScreenWatchDataPath(withSettings({ visionMode: 'disabled' } as Partial<PetConfig['settings']>)).kind, 'off');
const local = resolveScreenWatchDataPath(withSettings({ visionMode: 'dedicated-vision-model', visionModelProvider: 'openai', visionCustomApiUrl: 'http://127.0.0.1:11434/v1' } as Partial<PetConfig['settings']>));
assert.deepEqual(local, { host: '127.0.0.1', kind: 'local' });
const cloud = resolveScreenWatchDataPath(withSettings({ visionMode: 'dedicated-vision-model', visionModelProvider: 'openai', visionCustomApiUrl: 'https://api.example.com/v1' } as Partial<PetConfig['settings']>));
assert.deepEqual(cloud, { host: 'api.example.com', kind: 'cloud' });
assert.match(describeScreenWatchDataPath(cloud), /云端.*api\.example\.com/u);
assert.match(describeScreenWatchDataPath(local), /不经过外网/u);
const gemini = resolveScreenWatchDataPath(withSettings({ visionMode: 'dedicated-vision-model', visionModelProvider: 'gemini' } as Partial<PetConfig['settings']>));
assert.equal(gemini.kind, 'cloud');

console.log('screen-watch-data-path-smoke passed');
