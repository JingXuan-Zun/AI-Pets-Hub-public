// What a failed step means and what to do instead.
//
// 12-26: on the user's own pet every second failed step was followed by another failed one: she got
// "connect ECONNREFUSED 127.0.0.1:9223" or "cursor_target_not_reached" and tried the same again.
// Tools write their own reasons in plain words; what comes up raw from Windows, Chrome or an
// extension is put into words HERE, in one place, with one next step. A result that already names a
// next step is left alone. Low-level services keep their codes (tests and logs rely on them).

interface FailureRule {
  /** Which tools it is about; left out: any. */
  tools?: ReadonlySet<string>;
  when: RegExp;
  /** Replaces the raw words; left out when the tool's own words are fine. */
  say?: string;
  next: string;
}

const INPUT = new Set(['click', 'type_text', 'press_keys', 'scroll', 'drag']);
const BROWSER = new Set(['browser']);
const FILES = new Set(['files']);
const COMMAND = new Set(['run_command']);
const EXTENSION = new Set(['mcp']);

const RULES: FailureRule[] = [
  // Mouse and keyboard.
  { next: '等一两秒，同一个地方再点一次；还不行就改用键盘（press_keys：Tab、回车、快捷键），或告诉用户。', say: '鼠标没能移到那里（用户可能正在用鼠标，或屏幕锁着）', tools: INPUT, when: /cursor_target_not_reached/u },
  { next: '先 focus_window 把要操作的窗口放到最前，再 read_window 拿新的编号。', say: '那个位置现在被别的窗口挡住了', tools: INPUT, when: /target_hit_test_mismatch/u },
  { next: '先 focus_window，再做一次。', say: '那个窗口没能放到最前面', tools: INPUT, when: /target_window_not_foreground/u },
  { next: '不要重试。告诉用户这个窗口得他自己点，或者换一个不用它的办法。', say: '这个窗口是用管理员身份打开的，你点不了它', tools: INPUT, when: /target_requires_elevation|integrity_level_mismatch/u },
  // Her browser.
  { next: '知道要看哪个网页就先用 open_url 打开，再 read_page；用户问的就是你浏览器里开着什么，直接说没开着；用户说的是他自己的浏览器，才用 list_windows 和 read_window。', say: '你的浏览器现在没开着（用完会自动关）', tools: BROWSER, when: /connect ECONNREFUSED [\d.:]+/u },
  { next: '等两三秒再 read_page 一次；还是没有就别反复读，换一个网页，或告诉用户。', say: '页面上没读到文字（可能还在加载、要先登录，或者全是图片和视频）', tools: BROWSER, when: /No usable page text was extracted\.?/u },
  { next: '先 list_tabs 看现在有哪些标签页，用最新的 id；没有就 open_url 重新打开。', say: '没有对得上的标签页', tools: BROWSER, when: /No matching controlled browser tab was found\.?/u },
  { next: '用 open_url 重新打开这个网址。', say: '和网页的连接断了', tools: BROWSER, when: /(?:The selected tab does not expose a (?:readable )?DevTools websocket|DevTools (?:websocket|request|command)[^.\n]*)\.?/u },
  { next: '告诉用户：在 设置 → 系统 里填一下浏览器的位置。', say: '没找到 Chrome 或 Edge', tools: BROWSER, when: /Chrome or Edge was not found\.[^\n]*/u },
  // Files.
  { next: '不要换办法去读，告诉用户这个你看不了；要改桌宠的设置用 settings。', say: '这里存着密钥、登录数据或桌宠自己的数据，不给看', when: /This path holds credentials, keys or private app data[^.\n]*\.?/u },
  { next: '别猜路径：用 files 的 search 按名字找（不写位置就找所有的盘），或用 list 看那个文件夹里有什么。', say: '没有这个文件或文件夹', tools: FILES, when: /Path does not exist\.?|ENOENT[^\n]*/u },
  { next: '别猜路径：用 files 的 search 按名字找（不写位置就找所有的盘），或用 list 看那个文件夹里有什么。', tools: FILES, when: /找不到(?:文件|文件夹|这个位置| ?[A-Za-z]:)|没有这个文件夹/u },
  { next: '请用户关掉正用着它的程序，或者换个名字另存；不要反复试。', say: '文件正被别的程序用着', tools: FILES, when: /EBUSY[^\n]*|EPERM[^\n]*|[^\n：]*being used by another process[^\n]*/u },
  { next: '换到桌面、文档、下载这类用户自己的文件夹，或告诉用户没有权限。', say: '没有权限动这个位置', tools: FILES, when: /EACCES[^\n]*|[^\n：]*Access (?:to the path[^\n]*|is) denied\.?/iu },
  { next: '换个名字，或先问用户要不要覆盖。', say: '已经有同名的了', tools: FILES, when: /EEXIST[^\n]*|[^\n。：]*already exists\.?/u },
  { next: '写完整的路径（像 C:\\Users\\…\\a.txt）；不知道桌面、下载在哪就先用 places。', tools: FILES, when: /需要完整的绝对路径|文件夹要写完整路径/u },
  { next: '这是个文件夹：看里面用 list，打开它用 open。', say: '这不是文件', tools: FILES, when: /Path is not a file\.?/u },
  // Commands (most say it themselves: electron/commandOutput.cjs, lookPipeline.cjs).
  { next: '不要换写法去读，告诉用户这个你看不了。', tools: COMMAND, when: /这条命令碰到了|不能在桌宠自己的数据文件夹里/u },
  { next: '按上面的原因改一次；还不行就停下，告诉用户卡在哪里。', tools: COMMAND, when: /exit code \d+/u },
  // Extensions.
  { next: '先用 mcp 的 list 看这个工具要哪些参数，改对再试一次。', tools: EXTENSION, when: /schema|required propert|invalid (?:arguments?|params?|input)|validation|参数/iu },
  { next: '先用 mcp 的 list 看现在有哪些扩展和工具，用上面的名字。', tools: EXTENSION, when: /unknown tool|tool[^\n]{0,40}not found|没有找到/iu },
  { next: '再试一次；还不行就换别的工具，或告诉用户这个扩展没连上（设置 → 扩展 → 插件里能看到）。', tools: EXTENSION, when: /not connected|connection closed|spawn |timed? ?out|超时/iu },
  // Anything that goes out to the net.
  { next: '过几秒再试一次；还不行就告诉用户，可能是网络或代理的问题。', say: '连不上（网络、代理或对方网站的问题）', when: /(?:TypeError: )?fetch failed|(?:connect |read |getaddrinfo )?(?:ETIMEDOUT|ENOTFOUND|ECONNRESET|EAI_AGAIN)[^\n]*/u },
  { next: '只用给你的这些工具；做不到就如实告诉用户。', when: /^没有叫 .+ 的工具/u },
];

const HAS_NEXT_STEP = /下一步：|直接告诉用户|如实告诉用户|问用户是哪个/u;

/** The failed result as she gets it: raw words made plain, and one next step after them. */
export function withNextStep(tool: string, content: string): string {
  if (HAS_NEXT_STEP.test(content)) return content;
  const rule = RULES.find((item) => (!item.tools || item.tools.has(tool)) && item.when.test(content));
  if (!rule) return content;
  const said = rule.say ? content.replace(rule.when, rule.say) : content;
  // Right behind the reason: a desktop result goes on with the whole list of the window.
  const at = rule.say ? said.indexOf(rule.say) : said.search(rule.when);
  const lineEnd = said.indexOf('\n', Math.max(at, 0));
  const head = (lineEnd < 0 ? said : said.slice(0, lineEnd)).replace(/[。.\s]*$/u, '。');
  return `${head}\n下一步：${rule.next}${lineEnd < 0 ? '' : said.slice(lineEnd)}`;
}

const LOAD_ERRORS: Array<[RegExp, string]> = [
  [/INTERNET_DISCONNECTED/u, '电脑没有连上网'],
  [/NAME_NOT_RESOLVED|ADDRESS_INVALID/u, '找不到这个网址，可能写错了'],
  [/CERT|SSL/u, '这个网站的安全证书有问题'],
  [/PROXY|TUNNEL/u, '代理没连上'],
  [/TIMED_OUT/u, '等了很久没有回应'],
];

/**
 * Chrome's own error page read as if it were the site (12-26: a site that timed out counted as
 * opened, and she told what "the page" said). Short, with Chrome's code on it. Null: a real page.
 */
export function pageLoadFailure(text: string): string | null {
  const code = /\bERR_[A-Z_]{4,}\b/u.exec(text)?.[0];
  if (!code || text.length > 1200 || !/无法访问|连接不是私密|没有连接到互联网|未连接到互联网|无法正常运作|网页走失|can.t be reached|isn.t (?:working|private)|No internet/iu.test(text)) return null;
  const why = LOAD_ERRORS.find(([pattern]) => pattern.test(code))?.[1] ?? '连不上';
  return `失败：网页没有打开：${why}（${code}）。\n下一步：别反复打开同一个网址；用 web_search 查，或换一个网站。用户就是要看这个网站的话，告诉用户它现在打不开，可能是网站、网络或代理的问题。`;
}

/**
 * The same call failing again within one reply. Forgotten once something on the computer changed:
 * opening a file again after making it is not the same try.
 */
export function createRepeatedFailures() {
  const failed = new Map<string, number>();
  return {
    changed: () => failed.clear(),
    note: (tool: string, args: Record<string, unknown>, content: string) => {
      const key = `${tool} ${JSON.stringify(args, Object.keys(args).sort())}`;
      const times = (failed.get(key) ?? 0) + 1;
      failed.set(key, times);
      return times < 2 ? content : `${content}\n（和刚才一模一样的做法，已经失败 ${times} 次。别再原样试：换一种做法，或者告诉用户卡在哪里。）`;
    },
  };
}
