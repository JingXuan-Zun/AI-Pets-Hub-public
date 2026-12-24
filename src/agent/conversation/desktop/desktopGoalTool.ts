import { formatGoalVerification, GOAL_CHECK_KINDS, parseGoalChecks, verifyGoalChecks } from '../conversationGoalCheck';
import type { DesktopSession } from './desktopSession';
import { tool, type ConversationDesktopTool } from './desktopToolTypes';

// verify_goal: the end state of a task that changed something, checked against a fresh look
// at the computer (see conversationGoalCheck.ts).
export function createDesktopGoalTool(s: DesktopSession): ConversationDesktopTool {
  return tool('verify_goal', [
    '核对任务结果。改动了电脑上东西的任务（开软件、打字、点按钮、移窗口、写文件、打开网页……）全部做完后、告诉用户“做完了”之前调用一次。',
    '把用户要的最终结果拆成 1～6 条能检查的：window_open 某个窗口开着（screen 可写 primary 主屏 / secondary 副屏）；window_closed 窗口已关；window_text 窗口里有某段文字；',
    'file_exists / file_absent / file_contains 文件存在 / 已不在 / 里面有某段文字（target 写完整路径）；browser_page 她的浏览器里开着某个网页（target 写标题或网址里的字）；other 其他没法自动核对的。',
    'target 写窗口标题里的字或程序名（如 Notepad、Calculator）。会重新看一遍电脑来核对，不看之前工具说了什么。',
    '核对的是用户要的最终结果（例如“启动英雄联盟”就核对游戏客户端开着），不要核对中途用过的启动器、安装器这类会自己关掉或缩到托盘的窗口。',
  ].join(''), {
    checks: {
      description: '要核对的几条',
      items: {
        properties: {
          kind: { enum: GOAL_CHECK_KINDS, type: 'string' },
          screen: { description: 'window_open：应该在哪块屏幕（可选）', enum: ['primary', 'secondary'], type: 'string' },
          target: { description: '窗口标题 / 程序名、文件完整路径、网页标题或网址里的字，或 other 的说明', type: 'string' },
          text: { description: 'window_text / file_contains：应该出现的文字', type: 'string' },
        },
        required: ['kind', 'target'],
        type: 'object',
      },
      type: 'array',
    },
  }, ['checks'], async (args) => {
    const checks = parseGoalChecks(args.checks);
    if (!checks.length) return { content: '需要 checks：至少一条能核对的结果（kind + target）。' };
    const verification = await verifyGoalChecks(checks, {
      ...s.deps.goalReaders,
      listWindows: async () => {
        await s.refreshWindows();
        return s.windows;
      },
      readWindowText: async (window) => {
        const seen = await s.deps.observeElements(window);
        // Labels and OCR miss what is typed in a document (OCR dropped Notepad's second line);
        // the document's own text is read first.
        return [seen.documentText ?? '', ...seen.elements.map((element) => element.label)].filter(Boolean).join('\n');
      },
    });
    const content = formatGoalVerification(verification);
    return { compact: content.split('\n')[0], content, verification };
  });
}
