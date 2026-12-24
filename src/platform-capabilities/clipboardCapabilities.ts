import { computerControl } from './computerControlTypes';
import { stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// The clipboard (12-25). Writing is what "复制给我，我自己粘贴" means. What is in it may be a password,
// and reading sends it to the model: only when the user's own words are about it, otherwise a card.

const ABOUT_CLIPBOARD = /剪贴板|剪切板|粘贴板|复制|拷贝|粘贴|clipboard/iu;

const clipboard: PlatformCapability = {
  args: [
    { description: 'read 看剪贴板里的文字，write 把 text 放进剪贴板，clear 清空。', enumValues: ['read', 'write', 'clear'], key: 'action', required: true, type: 'string' },
    { description: 'write：要放进去的文字，原样写全。', key: 'text', type: 'string' },
  ],
  confirmWhen: (args, request) => stringArg(args, 'action') === 'read' && !ABOUT_CLIPBOARD.test(request ?? ''),
  describe: (args) => (stringArg(args, 'action') === 'write' ? '把一段文字放进剪贴板' : stringArg(args, 'action') === 'clear' ? '清空剪贴板' : '看剪贴板里的文字'),
  description: 'The clipboard of this computer: “剪贴板里是什么”“看看我刚复制的”“把这段话复制给我，我自己粘贴”“清空剪贴板”. To put a screenshot there use the picture tool with save_to=clipboard. Reading only when the user asks about what they copied.',
  group: '电脑',
  id: 'clipboard.use',
  risk: 'change',
  run: async (_context, args) => {
    const action = stringArg(args, 'action');
    if (action !== 'read' && action !== 'write' && action !== 'clear') return { ok: false, text: 'action 只能是 read、write、clear。' };
    const result = await computerControl({ action, kind: 'clipboard', ...(action === 'write' ? { text: typeof args.text === 'string' ? args.text : '' } : {}) });
    if (!result.ok) return { ok: false, text: `没成功：${result.error ?? '未知原因'}` };
    if (action === 'write') return { ok: true, text: `放进剪贴板了（${result.length} 个字），用户按 Ctrl+V 就能粘贴。` };
    if (action === 'clear') return { ok: true, text: '剪贴板清空了。' };
    if (result.text) return { ok: true, text: `剪贴板里的文字${(result.length ?? 0) > result.text.length ? `（共 ${result.length} 个字，只看了前面一段）` : ''}：\n${result.text}` };
    return { ok: true, text: result.image ? '剪贴板里是一张图片，不是文字。' : '剪贴板里没有文字。' };
  },
  title: '剪贴板',
};

export const CLIPBOARD_CAPABILITIES: PlatformCapability[] = [clipboard];
