import { computerControl, TEST_MODE_NOTE, type EndableProgram } from './computerControlTypes';
import { stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// Ending a program that is stuck (12-24). What it had not saved is gone, so it is asked every time —
// and the card names the program that was really found, with its windows, not the words she used.

const programText = (program: EndableProgram) => `${program.label}（${program.file}${program.hung ? '，没有响应' : ''}）`;

export function endProgramApproval(program: EndableProgram) {
  const windows = program.windows.slice(0, 4).map((title) => `「${title.length > 40 ? `${title.slice(0, 40)}…` : title}」`).join('、');
  return {
    detail: [
      `${programText(program)}，占内存 ${program.mb} MB。`,
      windows ? `会关掉的窗口：${windows}${program.windows.length > 4 ? ` 等 ${program.windows.length} 个` : ''}。` : '它现在没有窗口，只在后台。',
      program.hung ? '它已经没有响应了。' : '它现在看着没有卡住，正常关窗口就行；还要强制结束吗？',
      '没保存的内容会丢。',
    ].join(''),
    irreversible: true,
    title: `强制结束「${program.label}」，没保存的内容会丢`,
  };
}

const endProgram: PlatformCapability = {
  args: [{ description: '哪个程序，例如“微信”“chrome”。用户只说“卡死的那个”就不填，会找没有响应的程序。', key: 'name', type: 'string' }],
  description: [
    'Force a stuck program to end: “微信卡死了，关掉它”“把没反应的那个关了”“游戏退不出去了”“强制结束 xx”. The user is asked on a card that names the program that was found.',
    'Only when it is stuck or will not close: a program that still works is closed with close_window, which lets it save. Never end anything on your own idea. Never use commands for this.',
  ].join(' '),
  describe: (args) => `强制结束${stringArg(args, 'name') ? `「${stringArg(args, 'name')}」` : '没有响应的程序'}`,
  // Asked in run(), which knows what was found.
  confirmWhen: () => false,
  group: '电脑',
  id: 'program.end',
  risk: 'change',
  run: async (context, args) => {
    if (!context.requestApproval) return { ok: false, text: '强制结束程序要先问过用户，请在聊天里说。' };
    const name = stringArg(args, 'name');
    const found = await computerControl({ action: 'find', kind: 'program', name });
    if (!found.ok) return { ok: false, text: `没查成：${found.error ?? '未知原因'}` };
    if (found.protectedName) return { ok: false, text: `${found.protectedName} 是 Windows 自己的部分（或者就是我自己），不能结束。告诉用户。` };
    if (found.unclear) return { ok: false, text: `有 ${found.unclear.count} 个互不相关的 ${found.unclear.name} 在后台跑，分不清是哪个，没有结束。照实告诉用户。` };
    const [program, ...others] = found.programs ?? [];
    if (!program) return { ok: false, text: name ? `没找到「${name}」。开着窗口的程序：${found.open?.join('、') || '没有'}。名字对得上就用上面的名字再试一次，否则告诉用户。` : '现在没有不响应的程序。问用户是哪一个。' };
    if (others.length || !found.ticket) return { ok: false, text: `对得上的不止一个：${[program, ...others].map(programText).join('；')}。问用户是哪一个。` };
    if (!await context.requestApproval(endProgramApproval(program))) return { ok: false, text: '用户没有同意，没有结束它。不要再重复请求，直接告诉用户。' };
    const ended = await computerControl({ action: 'end', kind: 'program', ticket: found.ticket });
    if (ended.dryRun) return { ok: true, text: `结束${program.label}。${TEST_MODE_NOTE}` };
    if (ended.ok) return { ok: true, text: `${program.label} 已经结束了。用户要的话可以用 launch_app 重新打开。` };
    if (ended.error === 'denied') return { ok: false, text: `${program.label} 是用管理员身份开的，我没有权限结束它。让用户用任务管理器（Ctrl+Shift+Esc）关。` };
    return { ok: false, text: ended.error === 'expired' ? '等得太久了，再说一次我重新找。' : `${program.label} 还在，没能结束：${ended.error ?? '未知原因'}` };
  },
  title: '强制结束卡死的程序',
};

export const PROGRAM_END_CAPABILITIES: PlatformCapability[] = [endProgram];
