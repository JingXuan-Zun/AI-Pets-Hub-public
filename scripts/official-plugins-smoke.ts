import assert from 'node:assert/strict';

// Official plugins (dev assistant, QQ, WeChat, ComfyUI) are not installed by default: hidden
// tools and settings until installed; what the user already used counts as installed; the
// character can install one after a yes and check how far the setup got.

const store = new Map<string, string>();
let settingsOpened = 0;
(globalThis as { window?: unknown }).window = {
  desktopPetShell: {
    devAgent: { status: async () => ({ installed: true, loggedIn: false, version: '2.0.0' }) },
    openSettingsWindow: () => { settingsOpened += 1; },
    weixin: { status: async () => ({ accounts: [], running: false }) },
  },
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    removeItem: (key: string) => { store.delete(key); },
    setItem: (key: string, value: string) => { store.set(key, value); },
  },
};

const official = await import('../src/plugins/officialPlugins');
const { isCapabilityEnabledForPet } = await import('../src/plugins/pluginCapabilityAccess');
const { isPluginEnabledForPet, setPluginEnabledForPet } = await import('../src/plugins/pluginRoleAccess');
const { listSettings } = await import('../src/settings-manifest/settingsManifest');
const { OFFICIAL_PLUGIN_CAPABILITIES, describeInstallableOfficialPlugins, findOfficialPlugin } = await import('../src/plugins/officialPluginCapabilities');
const { PLUGIN_CAPABILITIES } = await import('../src/plugins/pluginCapabilities');
const { DEFAULT_CONFIG } = await import('../src/constants');

const settings = structuredClone(DEFAULT_CONFIG.settings);
const pageOf = (id: string) => listSettings().filter((definition) => definition.pageId === id).length;
const qqSettingsBefore = pageOf('platform-qq');

// Before the first-start check nothing is hidden.
assert.equal(official.isOfficialPluginInstalled('dev-agent'), true);
assert.equal(official.isOfficialPluginInstalled('native:weather'), true, 'not official → always installed');

// Fresh user: nothing set up → none installed.
assert.equal(official.ensureOfficialPluginsRecorded(settings), true);
assert.equal(official.ensureOfficialPluginsRecorded(settings), false, 'only once');
for (const id of official.OFFICIAL_PLUGIN_IDS) assert.equal(official.isOfficialPluginInstalled(id), false, id);
assert.equal(isCapabilityEnabledForPet('images.generate', 'a'), false, 'ComfyUI tools hidden');
assert.equal(isCapabilityEnabledForPet('weixin.login', 'a'), false, 'WeChat tools hidden');
assert.equal(isCapabilityEnabledForPet('weather.current', 'a'), true);
if (qqSettingsBefore) assert.equal(pageOf('platform-qq'), 0, 'QQ settings hidden until installed');

// Existing user: what they used counts as installed.
official.resetOfficialPlugins();
const used = structuredClone(settings);
(used.qqBridge as { enabled: boolean }).enabled = true;
(used.devAgent as { workspaces: unknown[] }).workspaces = [{ path: 'D:/x' }];
official.ensureOfficialPluginsRecorded(used);
assert.equal(official.isOfficialPluginInstalled('qq-bridge'), true);
assert.equal(official.isOfficialPluginInstalled('dev-agent'), true);
assert.equal(official.isOfficialPluginInstalled('comfyui'), false);
assert.equal(official.isOfficialPluginInstalled('weixin-bridge'), false);

// Uninstall turns the feature off.
assert.equal(official.withOfficialPluginOff({ ...DEFAULT_CONFIG, settings: used }, 'native:qq-bridge').settings.qqBridge.enabled, false);

// Finding by name / id.
assert.equal(findOfficialPlugin('开发助手')?.id, 'dev-agent');
assert.equal(findOfficialPlugin('native:comfyui')?.id, 'comfyui');
assert.equal(findOfficialPlugin('微信')?.id, 'weixin-bridge');
assert.equal(findOfficialPlugin('天气'), null);

// Her tools are registered, and the install tool's description lists what is not installed.
const ids = PLUGIN_CAPABILITIES.map((capability) => capability.id);
assert.ok(ids.includes('plugins.install_official') && ids.includes('plugins.setup_status'));
const install = OFFICIAL_PLUGIN_CAPABILITIES.find((capability) => capability.id === 'plugins.install_official')!;
const status = OFFICIAL_PLUGIN_CAPABILITIES.find((capability) => capability.id === 'plugins.setup_status')!;
assert.equal(install.risk, 'change', 'installing asks the user first');
assert.match(install.description, /ComfyUI/u);
assert.doesNotMatch(describeInstallableOfficialPlugins(), /开发助手/u, 'installed ones are not offered');

const config = { ...DEFAULT_CONFIG, settings: used };
const context = { configRef: { current: config }, petId: 'a' } as unknown as Parameters<typeof install.run>[0];

// Status of a plugin that is not installed points at installing it.
const notYet = await status.run(context, { name: 'ComfyUI' });
assert.match(notYet.text, /还没装/u);

// Install: marked installed, on for her, settings page opened, steps returned.
setPluginEnabledForPet('native:comfyui', 'a', false);
const installed = await install.run(context, { name: 'ComfyUI' });
assert.equal(installed.ok, true);
assert.equal(official.isOfficialPluginInstalled('comfyui'), true);
assert.equal(isPluginEnabledForPet('native:comfyui', 'a', true), true);
assert.equal(settingsOpened, 1);
assert.match(JSON.parse(store.get('desktop-pet.settings-page-request.v1')!).pageId, /platform-workflow/u);
assert.match(installed.text, /设置步骤/u);
assert.equal(isCapabilityEnabledForPet('images.generate', 'a'), true, 'ComfyUI tools back');
assert.match((await status.run(context, { name: 'ComfyUI' })).text, /还没导入工作流/u);

// Dev assistant progress: Claude Code installed but not logged in.
const dev = await status.run(context, { name: '开发助手' });
assert.match(dev.text, /还没登录/u);
assert.match(dev.text, /项目文件夹：1 个/u);

// Unknown name.
assert.equal((await install.run(context, { name: '天气' })).ok, false);

console.log('official plugins smoke ok');
