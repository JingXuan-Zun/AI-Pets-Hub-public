import type { PlatformCapability } from '../platform-capabilities/platformCapabilityTypes';
import { stringArg } from '../platform-capabilities/platformCapabilityArgs';
import { addCapabilityGap, listCapabilityGaps } from './capabilityGaps';

// Her side of the 缺的能力 list (capabilityGaps.ts): write down what she cannot do, and read the list.

export const CAPABILITY_GAP_CAPABILITIES: PlatformCapability[] = [
  {
    args: [
      { description: 'What the user wants, short, in Chinese (“用完浏览器后关掉它”).', key: 'wanted', required: true, type: 'string' },
      { description: 'What you lack for it, concretely (“浏览器工具没有关闭动作”“没有能定时发微信的工具”“设置里没有这一项”).', key: 'missing', required: true, type: 'string' },
    ],
    description: [
      'Write down something the user asked for that you CANNOT do: none of your tools or settings (settings.find) can do it.',
      'Use it instead of promising: when the user asks for something — now or as a standing rule (“以后…”“每次…”“用完记得…”) — and you checked that no tool or setting does it.',
      'Then tell the user plainly that you cannot do it yet and that it is on the 缺的能力 list (设置 → 体检) for the developer. Never say “知道了/下次会” for something you cannot do.',
    ].join(' '),
    describe: (args) => `记下做不到的事：${stringArg(args, 'wanted')}`,
    group: '体检',
    id: 'abilities.note_missing',
    risk: 'personal',
    run: (context, args) => {
      const wanted = stringArg(args, 'wanted');
      const missing = stringArg(args, 'missing');
      if (!wanted || !missing) return { ok: false, text: '需要 wanted（用户想要什么）和 missing（缺什么）。' };
      const { config, gap, repeated } = addCapabilityGap(context.configRef.current, { missing, petId: context.petId || 'primary', wanted });
      context.configRef.current = config;
      context.onUpdateConfig(config, { persist: true });
      return {
        ok: true,
        text: repeated
          ? `已经在“缺的能力”清单上了（用户第 ${gap.count} 次要这个）。如实告诉用户：现在还是做不到，清单在 设置 → 体检，开发者加上之前你没办法做。`
          : '记进“缺的能力”清单了（设置 → 体检）。如实告诉用户：这件事你现在做不到，缺的是什么，已经记下来等开发者加上；不要说“知道了/下次会”。',
      };
    },
    title: '记下做不到的事',
  },
  {
    args: [],
    description: 'Read the 缺的能力 list: things the user asked for that you could not do (open ones first). For “你还有哪些做不到的”“之前记的那些能力加上了吗”. Read only.',
    describe: () => '看缺的能力',
    group: '体检',
    id: 'abilities.list_missing',
    risk: 'read',
    run: (context) => {
      const gaps = listCapabilityGaps(context.configRef.current);
      if (!gaps.length) return { ok: true, text: '“缺的能力”清单是空的。' };
      const open = gaps.filter((gap) => gap.status === 'open');
      const done = gaps.filter((gap) => gap.status === 'done');
      const line = (gap: (typeof gaps)[number]) => `- ${gap.wanted}（缺：${gap.missing}；${gap.count} 次，最近 ${new Date(gap.lastAt).toLocaleDateString()}）`;
      return {
        ok: true,
        text: [
          open.length ? `还做不到的（${open.length} 条）：\n${open.map(line).join('\n')}` : '没有还做不到的。',
          done.length ? `用户标记为已加上的：\n${done.map(line).join('\n')}` : '',
        ].filter(Boolean).join('\n'),
      };
    },
    title: '看缺的能力',
  },
];
