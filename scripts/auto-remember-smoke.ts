// 12-03 (user): memories she proposes are remembered by default, without clicking 记住; growths
// still wait for the user; the switch and her settings tool turn it back to "ask each time".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAutoRememberable, isAutoRememberOn } from '../src/neural-memory/useAutoRememberProposals';
import '../src/settings-manifest/coreSettingDefinitions';
import { findSettings, getSetting } from '../src/settings-manifest/settingsManifest';
import { DEFAULT_CONFIG } from '../src/constants';

const config = DEFAULT_CONFIG;
assert.equal(isAutoRememberOn(config), true, 'on by default (older configs have no value)');
assert.equal(isAutoRememberOn({ ...config, settings: { ...config.settings, memoryAutoRemember: false } }), false);

const base = { content: 'x', createdAt: 1, id: 'p', reason: '', roleId: 'r', sourceExcerpt: '', sourceMessageIds: [], type: 'experience' } as never;
assert.equal(isAutoRememberable(base), true, 'a new memory');
assert.equal(isAutoRememberable({ ...(base as object), replacesNodeId: 'n', replacesText: 'old' } as never), true, 'a rewrite (old wording kept in the history)');
assert.equal(isAutoRememberable({ ...(base as object), scope: 'shared' } as never), true, '关于你');
assert.equal(isAutoRememberable({ ...(base as object), growth: { evidenceNodeIds: [], kind: 'preference' } } as never), false, 'a growth still waits for the user');

// She can switch it back: "以后记东西先问我".
assert.ok(findSettings('记东西先问我').some((item) => item.id === 'memory.autoRemember'));
const remember = getSetting('memory.autoRemember')!;
assert.equal(remember.read(config), true);
assert.equal(remember.write(config, false).settings.memoryAutoRemember, false);

// Approved exactly like clicking 记住 (the same function), and the spoken question is skipped while it is on.
assert.match(readFileSync('src/neural-memory/useAutoRememberProposals.ts', 'utf8'), /approveNeuralMemoryProposal\(/u);
assert.match(readFileSync('src/neural-memory/useVoiceMemoryAsk.ts', 'utf8'), /isAutoRememberOn\(config\)/u);
// 12-03 later: a failed write (the graph written at the same moment) is tried again, and proposals
// that arrive while a run is busy are picked up after it.
const hook = readFileSync('src/neural-memory/useAutoRememberProposals.ts', 'utf8');
assert.match(hook, /AUTO_REMEMBER_ATTEMPTS = 4/u);
assert.match(hook, /稍后再试/u);
assert.match(hook, /setWake/u);
console.log('auto remember smoke ok');
