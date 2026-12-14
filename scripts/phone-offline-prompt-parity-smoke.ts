// Smoke: the phone app's copy of the memory / global-knowledge selection (ai-pets-hub-mobile
// src/promptSelection.ts) picks exactly what the PC picks (services/geminiPromptService.ts).
// Skipped when the phone app checkout is not next to this one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCharacterReplyTurnContext } from '../src/services/geminiPromptService';
import { formatCharacterMemoryItemsForPrompt } from '../src/character-memory/characterMemoryTypes';
import { formatSharedUserMemoryForPrompt } from '../src/character-memory/sharedUserMemory';
import { DEFAULT_CONFIG, DEFAULT_PERSONALITY } from '../src/constants';
const DEFAULT_SETTINGS = DEFAULT_CONFIG.settings;

const phoneFile = path.resolve(process.cwd(), '..', 'ai-pets-hub-mobile', 'src', 'promptSelection.ts');
if (!fs.existsSync(phoneFile)) {
  console.log('phone-offline-prompt-parity-smoke: skipped (no phone app checkout)');
  process.exit(0);
}
const phone = await import(pathToFileURL(phoneFile).href);

const book = (title: string, body: string) => `# ${title}\n${body}`;
const globalKnowledgeBase = [
  book('给角色看的说明', '读资料时先看这一段。'),
  book('甲的档案', '甲擅长画画和修电脑，喜欢猫。'.repeat(20)),
  book('乙的档案', '乙负责做饭和记账，害怕打雷。'.repeat(20)),
  book('游戏设计', '这是一个动作游戏，有连招和闪避。'.repeat(40)),
].join('\n\n');
const personality = {
  ...DEFAULT_PERSONALITY,
  chatHistoryMemory: Array.from({ length: 40 }, (_, i) => `聊天记忆第${i}条：用户提到了旅行和猫的事情。`).join('\n\n'),
  memoryState: { items: Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, text: `自动记忆${i}：用户喜欢猫和画画`, createdAt: i, updatedAt: i })), summary: { text: '之前聊过旅行。', updatedAt: 1 } },
  userMemory: Array.from({ length: 50 }, (_, i) => `角色记忆${i}：甲会修电脑，乙会做饭。`).join('\n\n'),
} as typeof DEFAULT_PERSONALITY;
const settings = {
  ...DEFAULT_SETTINGS, globalKnowledgeBase, timeAwarenessEnabled: false, webSearchEnabled: false,
  sharedUserMemory: DEFAULT_SETTINGS.sharedUserMemory,
} as typeof DEFAULT_SETTINGS;

const source = {
  autoMemory: formatCharacterMemoryItemsForPrompt(personality.memoryState),
  chatMemory: personality.chatHistoryMemory,
  globalKnowledge: globalKnowledgeBase,
  hasAutoMemoryItems: true,
  roleMemory: personality.userMemory,
  sharedUserMemory: formatSharedUserMemoryForPrompt(settings.sharedUserMemory),
  summary: personality.memoryState?.summary?.text ?? '',
};
for (const input of ['甲会画画吗？', '说说乙的档案', '你们觉得整个游戏怎么样', '今天好累', '记住我喜欢猫']) {
  const pc = buildCharacterReplyTurnContext(personality, settings, [], input);
  const mine = phone.buildOfflineMemoryInstruction(source, [], input);
  assert.ok(mine && pc.includes(mine), `phone picks the same memories and knowledge for: ${input}`);
}
console.log('phone-offline-prompt-parity-smoke: ok');
