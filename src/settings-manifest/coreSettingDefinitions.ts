import { activeApiProfile, applyApiProfile, readApiProfiles } from '../settings/apiProfiles';
import { GROUP_CHAT_MAX_DELAY_MS, GROUP_CHAT_MIN_DELAY_MS, normalizeGroupChatSpeedDelay } from '../components/chat/group/groupChatSpeed';
import type { PetConfig } from '../types';
import { registerSettings, type SettingValue } from './settingsManifest';

// App settings (not from a plugin) the character may change through the settings manifest.

registerSettings([
  {
    choices: (config) => readApiProfiles(config.settings).map((profile) => ({ label: profile.name, value: profile.id })),
    endsReply: true,
    forModel: '“换到备用模型”“用 Gemini 那个”“DeepSeek 好像挂了换一个”：切换到用户存好的另一套模型接口配置（从下一句话起生效）。',
    group: '模型',
    id: 'ai.apiProfile',
    kind: 'choice',
    label: '接口配置',
    pageId: 'ai-model',
    read: (config) => activeApiProfile(config.settings)?.id ?? '',
    risk: 'personal',
    write: (config, value) => {
      const profile = readApiProfiles(config.settings).find((item) => item.id === value);
      return profile ? { ...config, settings: { ...config.settings, ...applyApiProfile(config.settings, profile) } } : config;
    },
  },
]);

// 12-03 (audit 12-01 item 14): settings no hand-written tool covers, so she could not find them
// ("聊天记得多一点""别上网学习了""群聊说慢一点"). Same values and limits as the settings page.
const setting = <K extends keyof PetConfig['settings']>(key: K) => ({
  read: (config: PetConfig) => config.settings[key] as unknown as SettingValue,
  write: (config: PetConfig, value: SettingValue) => ({ ...config, settings: { ...config.settings, [key]: value } }),
});

registerSettings([
  {
    choices: [
      { label: '短（4096）', value: '4096' },
      { label: '推荐（8192）', value: '8192' },
      { label: '长（16384）', value: '16384' },
      { label: '很长（32768）', value: '32768' },
    ],
    forModel: '“聊天记得多一点 / 少一点”“前面说的你老忘”：每次回复带上多少最近的聊天（越长越记得前文，也越慢越贵）。',
    group: '记忆',
    id: 'chat.historyLength',
    kind: 'choice',
    label: '记得多少最近的聊天',
    pageId: 'ai-memory',
    read: (config) => String(config.settings.memoryDepth ?? 8192),
    risk: 'personal',
    write: (config, value) => ({ ...config, settings: { ...config.settings, memoryDepth: Number(value) || 8192 } }),
  },
  {
    forModel: '“以后记东西先问我”“记忆不用问我，直接记”：她想记的事是直接记下（默认），还是每条都等用户点“记住”。',
    group: '记忆',
    id: 'memory.autoRemember',
    kind: 'boolean',
    label: '自动记住',
    pageId: 'ai-memory',
    read: (config) => config.settings.memoryAutoRemember !== false,
    risk: 'personal',
    write: (config, value) => ({ ...config, settings: { ...config.settings, memoryAutoRemember: Boolean(value) } }),
  },
  {
    ...setting('webSearchEnabled'),
    forModel: '“打开 / 关掉联网搜索”“别上网查了”：回复和工具能不能联网搜索。',
    group: '联网',
    id: 'web.searchEnabled',
    kind: 'boolean',
    label: '联网搜索',
    pageId: 'ai-tools-web',
    risk: 'change',
  },
  {
    forModel: '“用完浏览器记得关掉”“浏览器别关，开着就行”：你用自己的浏览器做完一件事后，程序会不会帮你把它关掉（默认关；正在放视频时不关）。',
    group: '联网',
    id: 'browser.closeAfterUse',
    kind: 'boolean',
    label: '用完自动关浏览器',
    pageId: 'ai-tools-web',
    read: (config) => config.settings.browserCloseAfterUse !== false,
    risk: 'personal',
    write: (config, value) => ({ ...config, settings: { ...config.settings, browserCloseAfterUse: Boolean(value) } }),
  },
  {
    ...setting('webLearningEnabled'),
    forModel: '“别自己上网学东西了”“可以去网上学点东西”：角色会不会问用户能不能去上网学习。',
    group: '上网学习',
    id: 'web.learningEnabled',
    kind: 'boolean',
    label: '上网学习',
    pageId: 'platform-web-learning',
    risk: 'change',
  },
  {
    ...setting('timeAwarenessEnabled'),
    forModel: '“你要知道现在几点”“别管时间了”：回复时知不知道现在的日期和时间。',
    group: '聊天',
    id: 'chat.timeAwareness',
    kind: 'boolean',
    label: '知道现在的时间',
    pageId: 'ai-memory',
    risk: 'personal',
  },
  {
    forModel: '“群聊说慢一点 / 快一点”：群聊里一个角色说完到下一个角色开口隔多久（5 到 30 秒）。',
    format: (value) => `${Math.round(Number(value) / 1000)} 秒`,
    group: '群聊',
    id: 'groupChat.turnDelay',
    kind: 'number',
    label: '群聊里每人间隔',
    pageId: 'advanced-multi-agent',
    range: { max: GROUP_CHAT_MAX_DELAY_MS, min: GROUP_CHAT_MIN_DELAY_MS, step: 1000 },
    read: (config) => normalizeGroupChatSpeedDelay(config.settings.groupChatTurnDelayMs),
    risk: 'personal',
    write: (config, value) => ({ ...config, settings: { ...config.settings, groupChatTurnDelayMs: normalizeGroupChatSpeedDelay(Number(value)) } }),
  },
  {
    ...setting('desktopIconInteractionEnabled'),
    forModel: '“别去碰桌面图标”“可以去玩桌面图标”：桌宠会不会走到桌面图标那里玩。',
    group: '桌宠',
    id: 'pet.desktopIconPlay',
    kind: 'boolean',
    label: '和桌面图标玩',
    pageId: 'advanced-desktop-activity',
    risk: 'personal',
  },
  {
    ...setting('desktopMouseInteractionEnabled'),
    forModel: '“别追鼠标了”“可以跟着鼠标玩”：桌宠会不会去追鼠标。',
    group: '桌宠',
    id: 'pet.mousePlay',
    kind: 'boolean',
    label: '和鼠标玩',
    pageId: 'advanced-desktop-activity',
    risk: 'personal',
  },
  {
    ...setting('physicsEnabled'),
    forModel: '“头发衣服别晃了”“开物理效果”：模型的头发、衣服会不会跟着动作晃动（关掉更省资源）。',
    group: '桌宠',
    id: 'pet.physics',
    kind: 'boolean',
    label: '物理效果（头发衣服晃动）',
    pageId: 'desktop-model-library',
    risk: 'personal',
  },
]);
