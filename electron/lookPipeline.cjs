// Commands with a pipe: only ones that look and change nothing.
//
// 12-26: 11 of the 29 steps that failed on the user's own pet since 12-12 were look-ups like
// "Get-Process | Select-Object Name": every | was refused, and she tried again in other words. A
// command with a | now runs without a card, but ONLY when every part is on the lists below; anything
// not recognised is refused, never asked about. This is the one place that decides (the front end
// hands these commands over), so the lists are what such a command can do at most.
// Same for a Get-… with a table of conditions, which has a ; in it: -FilterHashtable @{Level=2; …}.
const NEEDS_LOOK_CHECK = /\||^\s*\(?\s*get-[a-z]+\s[^\n]*@\{/iu;

const TEXT_SOURCES = 'get-content|gc|cat|type|ipconfig|systeminfo|tasklist|netstat|whoami|hostname|nslookup|ping|driverquery|reg(?:\\.exe)?\\s+query';
const FIRST = {
  cmd: new RegExp(`^(?:dir|type|where(?:\\.exe)?|${TEXT_SOURCES.replace('get-content|gc|cat|type|', '')})(?=\\s|$)`, 'iu'),
  powershell: new RegExp(`^(?:get-[a-z]+|test-path|test-connection|resolve-path|gci|gps|gsv|ps|ls|dir|${TEXT_SOURCES})(?=\\s|$)`, 'iu'),
};
const TEXT_FIRST = new RegExp(`^(?:${TEXT_SOURCES})(?=\\s|$)`, 'iu');

// Sorting, choosing and laying out what came before: no files, no programs.
// ForEach-Object Kill would call a method by its name: only with a { … } that is checked.
const EACH = /^(?:foreach-object|foreach|%)\s*\{([^{}]*)\}$/iu;
const SHAPERS = /^(?:select-object|select|where-object|where|\?|sort-object|sort|measure-object|measure|group-object|group|format-table|ft|format-list|fl|format-wide|fw|out-string|get-unique|convertto-json|convertto-csv)(?=\s|$)/iu;
const REGISTRY_VALUES = /^(?:get-itemproperty|gp)(?:\s+-(?:name|erroraction|ea)\s+[\w,'*-]+)*\s*$/iu;
const FOLDER_VARIABLE = /\$env:(?:APPDATA|LOCALAPPDATA|USERPROFILE|TEMP|TMP|PROGRAMFILES|PROGRAMDATA|SYSTEMROOT|WINDIR|PUBLIC|HOMEDRIVE|HOMEPATH|SYSTEMDRIVE|COMPUTERNAME|USERNAME)(?![\w(:])/giu;
const NOT_PLAIN = /[$(){}@&;<>`]/u;

/**
 * Splits at | outside quotes. `raw` is the part as written; `plain` has every quoted text replaced
 * by '' so what is left is only the command's own words. Null: quoting that is not taken apart.
 */
function splitPipeline(command, shell) {
  if (/[`\u2018-\u201F\r\n]/u.test(command)) return null;
  if (shell === 'cmd' && /[%^]/u.test(command)) return null;
  const parts = [];
  let quote = '';
  let quoted = '';
  let raw = '';
  let plain = '';
  for (const char of command) {
    if (quote) {
      raw += char;
      if (char === quote) {
        // "…$(…)…" runs what is inside; '…' never does.
        if (quote === '"' && shell !== 'cmd' && !isPlainText(quoted)) return null;
        plain += "''";
        quote = '';
        quoted = '';
      } else quoted += char;
      continue;
    }
    if (char === '"' || (char === "'" && shell !== 'cmd')) { quote = char; raw += char; continue; }
    if (char === '|') { parts.push({ plain: plain.trim(), raw: raw.trim() }); raw = ''; plain = ''; continue; }
    raw += char;
    plain += char;
  }
  if (quote) return null;
  parts.push({ plain: plain.trim(), raw: raw.trim() });
  return parts;
}

// What may stand inside { … }: properties of the item, comparisons, sums, dates. Whatever is left
// after taking these away was not recognised.
const EXPRESSION_PARTS = [
  /\(\s*get-date\s*\)(?:\.date)?(?:\.add(?:days|hours|minutes|months|years)\(\s*-?\d+\s*\))?(?:\.date)?/giu,
  /\[datetime\]::(?:now|today)(?:\.add(?:days|hours|minutes|months|years)\(\s*-?\d+\s*\))?/giu,
  /\.(?:contains|startswith|endswith|tolower|toupper|trim|tostring)\((?:''|[\d,\s])*\)/giu,
];
const EXPRESSION_WORDS = [
  /\$_(?:\.[a-z]\w*)*/giu,
  /\$(?:true|false|null)\b/giu,
  /\[math\]::(?:round|floor|ceiling|truncate|abs|max|min)(?=\()/giu,
  /\[(?:int|long|double|decimal|string|datetime|version)\]/giu,
  /-(?:and|or|not|[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split)|join|f|as)\b/giu,
  /\b\d+(?:\.\d+)?(?:kb|mb|gb|tb)?\b/giu,
  /''/gu,
  /[-+*/%!(),\s]/gu,
];

/** "$($_.Name) $($_.Id)": only parts that are plain expressions themselves. */
function isPlainText(quoted) {
  let known = true;
  const rest = quoted.replace(FOLDER_VARIABLE, '')
    .replace(/\$\(((?:[^()'"]|\([^()'"]*\))*)\)/gu, (_whole, inside) => { known &&= isPlainExpression(inside); return ''; })
    .replace(/\$_(?!\w)/gu, '');
  return known && !rest.includes('$');
}

function isPlainExpression(text) {
  const withoutKnownCalls = EXPRESSION_PARTS.reduce((rest, part) => rest.replace(part, ' 0 '), text);
  // $_.Kill() and anything else that calls a method.
  if (/\$_[\w.]*\s*\(/u.test(withoutKnownCalls) || /\)\s*\./u.test(withoutKnownCalls)) return false;
  return EXPRESSION_WORDS.reduce((rest, part) => rest.replace(part, ''), withoutKnownCalls) === '';
}

const NAMED_COLUMN = /@\{\s*(?:n|name|l|label)\s*=\s*(?:''|[a-z]\w*)\s*;\s*(?:e|expression)\s*=\s*\{([^{}]*)\}\s*;?\s*\}/giu;
const BLOCK = /\{([^{}]*)\}/gu;

function isShaper(plain) {
  if (REGISTRY_VALUES.test(plain)) return true;
  const each = EACH.exec(plain);
  if (each) return isPlainExpression(each[1]);
  if (!SHAPERS.test(plain)) return false;
  let known = true;
  const take = (_whole, inside) => { known &&= isPlainExpression(inside); return ' '; };
  const rest = plain.replace(NAMED_COLUMN, take).replace(BLOCK, take).replace(/\$(?:true|false|null)\b/giu, ' ');
  return known && !NOT_PLAIN.test(rest);
}

/** findstr / find on what came before; a file name after the words would read that file instead. */
function isTextFind(plain) {
  const [word, ...args] = plain.split(/\s+/u);
  if (!/^find(?:str)?(?:\.exe)?$/iu.test(word) || NOT_PLAIN.test(plain)) return false;
  if (args.some((arg) => /^\/(?:f|g|d|a|off?line)\b/iu.test(arg))) return false;
  const words = args.filter((arg) => !arg.startsWith('/'));
  return words.length <= (args.some((arg) => /^\/c:/iu.test(arg)) ? 0 : 1);
}

/** Select-String straight after a text source; given objects or a second word it would open files. */
function isTextSelect(plain, index, first) {
  if (!/^(?:select-string|sls)(?=\s)/iu.test(plain) || index !== 1 || !TEXT_FIRST.test(first) || NOT_PLAIN.test(plain)) return false;
  const rest = plain.replace(/^\S+/u, '')
    .replace(/\s-(?:simplematch|casesensitive|notmatch|allmatches|quiet|list)\b/giu, '')
    .replace(/\s-context\s+\d+(?:,\d+)?/giu, '')
    .replace(/\s-pattern(?=\s)/iu, '')
    .trim();
  return rest.length > 0 && !rest.startsWith('-') && !/\s/u.test(rest);
}

const TABLE = /@\{([^{}]*)\}/gu;

/** Get-… with folders, dates and a table of conditions, and nothing that runs something else. */
function isLook(plain, shell) {
  if (!FIRST[shell].test(plain)) return false;
  let known = true;
  const rest = plain
    .replace(TABLE, (_whole, inside) => {
      known &&= inside.split(';').filter((entry) => entry.trim())
        .every((entry) => { const pair = /^\s*[a-z]\w*\s*=([^=]+)$/iu.exec(entry); return Boolean(pair) && isPlainExpression(pair[1]); });
      return ' ';
    })
    .replace(EXPRESSION_PARTS[0], ' ').replace(EXPRESSION_PARTS[1], ' ')
    .replace(FOLDER_VARIABLE, ' ').replace(/\$(?:true|false|null)\b/giu, ' ').replace(/\(x86\)/giu, ' ');
  return known && !NOT_PLAIN.test(rest);
}

/** "(Get-… | Where-Object {…}).Count" only reads a property of the answer: the inside is what runs. */
function withoutProperty(command) {
  if (!command.startsWith('(')) return command;
  let depth = 0;
  let quote = '';
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')' && (depth -= 1) === 0) {
      const after = /^(?:\.[a-z]\w*)*\s*(\|[\s\S]*)?$/iu.exec(command.slice(index + 1));
      return after ? `${command.slice(1, index)} ${after[1] ?? ''}`.trim() : command;
    }
  }
  return command;
}

const ALLOWED = 'Select-Object、Where-Object、Sort-Object、Measure-Object、Group-Object、Format-Table、Format-List、Out-String、ConvertTo-Json、ForEach-Object { 属性或文字 }、findstr';

/** `{ ok, parts }`: runs without asking; otherwise the reason, with what to do instead. */
function checkLookPipeline(command, shellName) {
  const shell = shellName === 'cmd' ? 'cmd' : 'powershell';
  const refuse = (reason) => ({ ok: false, reason: `不能用：${reason}` });
  const text = String(command ?? '').trim();
  if (/^\(?\s*\$\w+\s*=/u.test(text)) return refuse('查东西的命令里不能用变量，也不能一次写几条。下一步：直接写成一条 Get-… | 筛选 | 排版；要总数就写成 (Get-… | 筛选).Count，单独一条。');
  const parts = splitPipeline(shell === 'cmd' ? text : withoutProperty(text), shell);
  if (!parts) return refuse('带管道 | 的命令里，引号、反引号或变量的写法认不出来。下一步：文字用英文单引号括起来，去掉变量，再试一次。');
  if (parts.some((part) => !part.plain)) return refuse('管道 | 前后不能是空的（|| 也不行）。下一步：一次只写一条，分开运行。');
  const first = parts[0].plain;
  if (!isLook(first, shell)) {
    return refuse('带管道 | 或条件表的命令只能用来查东西：开头要是 Get-… 这类只看不改的命令，里面不能有变量、分号和别的命令。下一步：查东西就按这个改；要改东西就单独写成一条（会先问用户），或用专门的工具。');
  }
  const odd = parts.slice(1).find((part, index) => !(shell === 'cmd'
    ? isTextFind(part.plain)
    : isShaper(part.plain) || isTextFind(part.plain) || isTextSelect(part.plain, index + 1, first)));
  if (odd) {
    return refuse(shell === 'cmd'
      ? 'cmd 里管道 | 后面只能接 findstr 或 find。下一步：换成 PowerShell 的写法（shell 不用写）。'
      : `管道 | 后面的「${odd.raw.slice(0, 40)}」不在能用的里面。能接的有：${ALLOWED}；条件写成 { $_.属性 -like '文字' }，不能调用方法。下一步：去掉这一段，或分成两条查。`);
  }
  return { ok: true, parts: parts.map((part) => part.raw) };
}

module.exports = { NEEDS_LOOK_CHECK, checkLookPipeline, splitPipeline };
