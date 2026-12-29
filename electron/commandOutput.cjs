// What a command printed, readable, and what its end means.

/** UTF-8, or the code page of a Chinese Windows (cmd and reg write GBK: it came out as ????). */
function decodeOutput(value) {
  if (!Buffer.isBuffer(value)) return String(value ?? '');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(value);
  } catch {
    return new TextDecoder('gb18030').decode(value);
  }
}

/** PowerShell says the reason first; where it stood and the error's class follow and help nobody. */
function reasonOf(stderr) {
  const text = decodeOutput(stderr).replace(/\r/gu, '').trim();
  const place = text.search(/\n(?:所在位置|At line:|At [A-Za-z]:)/u);
  return (place > 0 ? text.slice(0, place) : text).replace(/\s*\n\s*/gu, ' ').trim();
}

/** Node puts the whole command line and the undecoded output into the message; the reason is enough. */
function describeExecError(error, stderr) {
  if (!error) return '';
  if (typeof error.code === 'number') {
    const reason = reasonOf(stderr);
    return `exit code ${error.code}${reason ? `: ${reason.slice(0, 600)}` : ''}`;
  }
  return error.message || String(error);
}

// These end with 1 when they looked and there is nothing: an answer, not a failure (12-26: she asked
// the registry seven times in other words because "nothing" looked like an error).
const LOOKS_AND_SAYS_NOTHING = /^\s*(?:reg(?:\.exe)?\s+query|findstr|find|where(?:\.exe)?)\b/iu;
const ENDS_WITH_FIND = /\|\s*find(?:str)?(?:\.exe)?\s[^|]*$/iu;
const POWERSHELL_LOOK = /^\s*\(?\s*(?:get-[a-z]+|test-path|test-connection|resolve-path|select-string|gci|gps|gsv|gp|gc|ls|dir|cat|type|ps)(?=\s|$|\))/iu;
const NOTHING_FOUND = '（命令正常跑完了：没有找到匹配的内容。）';
const NO_SUCH_COMMAND = /CommandNotFoundException|不是内部或外部命令|is not recognized as an internal/u;
const DENIED = /PermissionDenied|UnauthorizedAccess|拒绝访问|Access is denied|需要提升|requires elevation/iu;

const failed = (error, exitCode) => ({ error, exitCode: exitCode || 1 });
const answered = (stdout, note) => ({ error: '', exitCode: 0, stderr: '', stdout: [stdout, note].filter(Boolean).join('\n') });

/**
 * What the end of a command means, in words with a next step. PowerShell ends with 1 both when the
 * thing asked for is not there and when it could not look; the error's class (the same in every
 * language of Windows) tells them apart. Returns what to change in the result.
 */
function judgeCommandEnd(command, result, timeoutMs) {
  const { error, exitCode, stderr = '', stdout = '', timedOut } = result;
  if (timedOut) {
    return failed(`超过 ${Math.round(timeoutMs / 1000)} 秒还没跑完，停掉了。下一步：缩小范围（指定文件夹，少用 -Recurse）；找文件用 files 的 search_name，比命令快。`, exitCode);
  }
  if (NO_SUCH_COMMAND.test(stderr)) {
    const name = /ObjectNotFound: \(([^:)]+):/u.exec(stderr)?.[1];
    return failed(`这台电脑没有${name ? `「${name}」` : '这个'}命令（没装，或者要另外的模块）。下一步：别换着写法试同一个命令，用专门的工具或 Windows 自带的命令；都没有就告诉用户缺什么。`, exitCode);
  }
  const looks = POWERSHELL_LOOK.test(command);
  if (DENIED.test(stderr)) {
    // Some places could not be looked into, the rest was read.
    if (stdout && looks) return answered(stdout, '（有的位置没有权限看，跳过了；上面是看得到的部分。）');
    if (!stdout) return failed(`没有权限（要管理员才行）：${reasonOf(stderr).slice(0, 200)}。下一步：不要换命令重试，告诉用户这一项要用管理员身份才能看或改。`, exitCode);
  }
  // -ErrorAction SilentlyContinue: it ends with 1 for a place it could not see and says nothing; what it read was lost.
  if (exitCode === 1 && !stderr && (looks || ENDS_WITH_FIND.test(command))) return answered(stdout, stdout ? '' : NOTHING_FOUND);
  if (exitCode === 1 && LOOKS_AND_SAYS_NOTHING.test(command)) return answered(stdout, NOTHING_FOUND);
  if (exitCode === 1 && looks && /ObjectNotFound/u.test(stderr)) return answered(stdout, `（查过了，没有：${reasonOf(stderr).slice(0, 200)}）`);
  if (/ParameterBindingException|ParserError/u.test(stderr)) return { error: `${error.replace(/[。.\s]+$/u, '')}。下一步：命令的参数或写法错了，改对再试一次；不确定就换专门的工具。` };
  return {};
}

module.exports = { LOOKS_AND_SAYS_NOTHING, decodeOutput, describeExecError, judgeCommandEnd, reasonOf };
