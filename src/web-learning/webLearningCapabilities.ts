import { createNeuralPersonaNodeCommandService } from '../character-graph/neural-persona';
import { createNeuralMemoryRepository } from '../neural-memory/neuralMemoryStaging';
import type { PlatformCapability } from '../platform-capabilities/platformCapabilityTypes';
import { findDiaryEntry, siteSearchUrl } from './webLearningRules';
import { webLearningStore } from './webLearningStore';
import { startLearningSession } from './useWebLearning';

// Online learning by her own choice in chat (“我去B站学点东西吧” / the user says “去学点东西吧”),
// what she did, and deleting: a diary entry or a memory of her 知识记忆人格 graph. Every delete
// shows exactly what goes on a second confirmation (user, 2026-11-20).

const GROUP = '上网学习';

function str(args: Record<string, unknown>, key: string) {
  return typeof args[key] === 'string' ? (args[key] as string).trim() : '';
}

const go: PlatformCapability = {
  args: [
    { description: 'Where, in plain words: B站, 知乎, a forum or site name.', key: 'site', required: true, type: 'string' },
    { description: 'What to look at there, one sentence.', key: 'topic', required: true, type: 'string' },
    { description: 'Search words to start with.', key: 'query', required: true, type: 'string' },
  ],
  description: 'Go online on your own to learn / browse something (“我去B站刷一会儿视频区”), in your own browser, in the background; afterwards you tell the user what you found. Ask first: the card shows the user where you go. A daily cost limit for all characters together (the user sets it, default ¥3).',
  describe: (args) => `去${str(args, 'site') || '网上'}学习：${str(args, 'topic')}（今天的学习额度还剩 ¥${webLearningStore.leftToday().toFixed(2)}，所有角色合计每天 ¥${webLearningStore.budget()}）`,
  group: GROUP,
  id: 'web_learning.go',
  risk: 'change',
  run: (context, args) => {
    const site = str(args, 'site'); const topic = str(args, 'topic'); const query = str(args, 'query') || topic;
    if (!site || !topic) return { ok: false, text: '需要说清去哪、看什么。' };
    const petId = context.petId ?? '';
    const started = startLearningSession({
      configRef: context.configRef,
      onUpdateConfig: context.onUpdateConfig,
      petId,
      plan: { ask: '', query, site, topic },
    });
    return { ok: started.ok, text: started.ok ? `${started.text}${siteSearchUrl(site, query) ? '' : '（这个网站没有现成的搜索页，会先联网搜索再打开。）'}` : started.text };
  },
  title: '去网上学习',
};

const status: PlatformCapability = {
  args: [],
  description: 'Your online learning so far: today\'s spend of the ¥3 (all characters), and the last diary entries.',
  describe: () => '查看上网学习的情况',
  group: GROUP,
  id: 'web_learning.status',
  risk: 'read',
  run: () => {
    const entries = webLearningStore.get().entries.slice(-5).reverse();
    return {
      ok: true,
      text: [
        `今天的学习花了 ¥${webLearningStore.spentOn().toFixed(2)}，还剩 ¥${webLearningStore.leftToday().toFixed(2)}（所有角色合计每天 ¥${webLearningStore.budget()}）。`,
        entries.length ? '最近的上网日记：' : '还没有上网日记。',
        ...entries.map((entry) => `- ${new Date(entry.startedAt).toLocaleString()} ${entry.petName} 在${entry.site}：${entry.topic}——${entry.summary}`),
      ].join('\n'),
    };
  },
  title: '上网学习情况',
};

const deleteDiary: PlatformCapability = {
  args: [{ description: 'Which entry, in the user\'s words (“昨天看B站那条”, a site or topic word).', key: 'which', required: true, type: 'string' }],
  description: 'Delete one entry of the online-learning diary when the user asks. The user confirms the exact entry on a card first.',
  describe: () => '删除一条上网日记',
  group: GROUP,
  id: 'web_learning.diary_delete',
  // The confirmation is the exact-entry card inside run, not the generic one.
  risk: 'personal',
  run: async (context, args) => {
    const entries = webLearningStore.get().entries;
    const entry = findDiaryEntry(entries, str(args, 'which'));
    if (!entry) return { ok: false, text: entries.length ? '没找到对得上的日记，让用户说具体一点（哪天、哪个网站、看的什么）。' : '上网日记是空的。' };
    if (!context.requestApproval) return { ok: false, text: '删除要先给用户确认，这里没法确认。' };
    const confirmed = await context.requestApproval({
      detail: `${new Date(entry.startedAt).toLocaleString()} ${entry.petName} 在${entry.site}：${entry.topic}\n${entry.summary}`,
      irreversible: true,
      title: '删除这条上网日记？',
    });
    if (!confirmed) return { ok: true, text: '用户没有确认，没删。' };
    webLearningStore.removeEntry(entry.id);
    return { ok: true, text: `已删除：${entry.site}·${entry.topic}。` };
  },
  title: '删除上网日记',
};

const deleteMemory: PlatformCapability = {
  args: [{ description: 'Words from the memory to delete (what it was about).', key: 'which', required: true, type: 'string' }],
  description: 'Delete one memory from YOUR 知识记忆人格 graph when the user asks (“把你记得的那条…删了”). If several match, list them and ask which one; the user confirms the exact memory on a card first. Not for the shared 「关于你」 memory (that is the memory tool\'s forget).',
  describe: () => '删除她记忆里的一条',
  group: GROUP,
  id: 'memory.neural_delete',
  risk: 'personal',
  run: async (context, args) => {
    const roleId = context.petId ?? '';
    const words = str(args, 'which');
    if (!roleId || !words) return { ok: false, text: '需要说清删哪一条。' };
    const repository = createNeuralMemoryRepository();
    const loaded = await repository.load(roleId);
    if (loaded.status !== 'ok') return { ok: false, text: '你还没有知识记忆人格的记忆图谱。' };
    const parts = words.split(/[\s，,、]+/u).filter((part) => part.length >= 2);
    const matches = loaded.record.graph.nodes.filter((node) => {
      const text = `${node.influenceSummary ?? ''} ${node.retrievalSummary ?? ''}`;
      return text.includes(words) || (parts.length > 0 && parts.every((part) => text.includes(part)));
    });
    if (!matches.length) return { ok: false, text: '你的记忆里没找到对得上的，问问用户具体是哪一条。' };
    if (matches.length > 1) return { ok: false, text: `对得上的有 ${matches.length} 条，先把这些念给用户听、问删哪一条：\n${matches.slice(0, 6).map((node, index) => `${index + 1}. ${node.influenceSummary}`).join('\n')}` };
    const node = matches[0];
    if (node.protected) return { ok: false, text: '这一条是受保护的（比如人格节点），不能这样删；用户可以在记忆工作台里处理。' };
    if (!context.requestApproval) return { ok: false, text: '删除要先给用户确认，这里没法确认。' };
    const confirmed = await context.requestApproval({ detail: node.influenceSummary ?? '', irreversible: true, title: '删除这条记忆？' });
    if (!confirmed) return { ok: true, text: '用户没有确认，没删。' };
    const fresh = await repository.load(roleId);
    if (fresh.status !== 'ok') return { ok: false, text: '记忆图谱读不出来了，没删。' };
    const deleted = await createNeuralPersonaNodeCommandService({ repository }).deleteNode({ commandId: `chat-delete:${Date.now()}`, expectedRevision: fresh.record.revision, nodeId: node.nodeId, roleId });
    return deleted.status === 'ok' ? { ok: true, text: `已经忘掉了：${node.influenceSummary}` } : { ok: false, text: `没删成（${deleted.status}）。` };
  },
  title: '删除知识记忆里的一条',
};

export const WEB_LEARNING_CAPABILITIES: PlatformCapability[] = [go, status, deleteDiary, deleteMemory];
