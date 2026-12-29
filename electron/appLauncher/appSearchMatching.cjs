const path = require('path');
const { BROWSER_CATEGORY_QUERIES } = require('./appLauncherConstants.cjs');

const USUAL_BROWSER_WORDS = /^(?:用户|我|电脑|系统|自己|平时|平常|日常|经常|最|常|惯|一直|在|上|里|用|默认|那个|的)+(?=(?:网页)?浏览器$)/u;

function normalizeSearchText(value) {
  return String(value || '')
    .trim()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/\s+/g, '')
    .replace(/[()[\]{}【】（）「」『』"'“”‘’·._\-—:：，。,、]/g, '')
    .toLowerCase();
}

function scoreAppNameMatch(appName, query) {
  const normalizedName = normalizeSearchText(appName);
  const normalizedQuery = normalizeSearchText(query);

  if (!normalizedName || !normalizedQuery) {
    return 0;
  }

  if (normalizedName === normalizedQuery) {
    return 100;
  }

  if (normalizedName.startsWith(normalizedQuery)) {
    return 84;
  }

  if (normalizedName.includes(normalizedQuery)) {
    return 72;
  }

  if (normalizedQuery.includes(normalizedName)) {
    return 44;
  }

  return 0;
}

/**
 * An uninstaller, by its name or its file. It is never what "open X" means (12-28): Windows lists
 * uninstall.exe as the icon of Steam, so "打开Steam" started that, and "英雄联盟" found "英雄联盟卸载"
 * first because it is shorter. Removing a program has its own tool, which asks. A program that is
 * itself called an uninstaller (HiBit Uninstaller) is a program.
 */
function isUninstaller({ name = '', path: file = '' } = {}) {
  const base = path.win32.basename(String(file || '')).replace(/\.[a-z0-9-]+$/iu, '');
  return /卸载/u.test(`${name} ${base}`) || /^\s*unins/iu.test(name) || (/unins/iu.test(base) && !/unins/iu.test(name));
}

/** Words people put around a name; any other word means another program ("QQ音乐" is not QQ, 12-28). */
const AROUND_A_NAME = /电脑版|桌面版|客户端|中文版|国际版|国服|正式版|官方版?|最新版?|安装版|pc版?|软件|程序|应用|游戏|启动器|平台|浏览器|播放器|编辑器|app|desktop|client|launcher|microsoft|微软|adobe|google|谷歌|腾讯|网易|百度|windows|[\d.v版]/giu;

/** A name against what was asked for: containing the asked words is fine, being only a part of them is not. */
function scoreAskedName(appName, query) {
  const score = scoreAppNameMatch(appName, query);
  if (score !== 44) return score;
  const rest = normalizeSearchText(query).replace(normalizeSearchText(appName), ' ');
  return rest.replace(AROUND_A_NAME, '').trim() ? 0 : score;
}

function isBrowserCategoryQuery(query) {
  // “我常用的浏览器”“电脑上的默认浏览器”: still just "the browser" (12-24).
  const normalizedQuery = normalizeSearchText(query).replace(USUAL_BROWSER_WORDS, '');
  return BROWSER_CATEGORY_QUERIES
    .map(normalizeSearchText)
    .includes(normalizedQuery);
}

function uniquePaths(paths) {
  return Array.from(new Set(paths.filter((item) => item && typeof item === 'string')));
}

function uniqueCaseInsensitive(values) {
  const seenValues = new Set();
  return values
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value) => {
      const key = value.toLowerCase();
      if (seenValues.has(key)) {
        return false;
      }

      seenValues.add(key);
      return true;
    });
}

function normalizeAliasList(values) {
  const seenAliases = new Set();

  return (Array.isArray(values) ? values : [values])
    .flatMap((value) => String(value || '').split(/[,\n;；、]/u))
    .map((value) => value.trim())
    .filter(Boolean)
    .filter((value) => {
      const key = normalizeSearchText(value);
      if (!key || seenAliases.has(key)) {
        return false;
      }

      seenAliases.add(key);
      return true;
    });
}

function scoreRememberedAppMatch(appEntry, query) {
  const scores = [
    scoreAskedName(appEntry.name, query),
    ...appEntry.aliases.map((alias) => scoreAskedName(alias, query)),
  ];
  const normalizedQuery = normalizeSearchText(query);

  if (appEntry.aliases.some((alias) => normalizeSearchText(alias) === normalizedQuery)) {
    scores.push(120);
  }

  return Math.max(0, ...scores);
}

function scoreIndexedAppMatch(appEntry, query, options = {}) {
  if (isUninstaller(appEntry)) return 0;
  const scores = [
    scoreAskedName(appEntry.name, query),
    ...(Array.isArray(appEntry.aliases)
      ? appEntry.aliases.map((alias) => scoreAskedName(alias, query))
      : []),
  ];

  if (appEntry.userDefined) {
    scores.push(scoreRememberedAppMatch(appEntry, query));
  }

  if (options.browserCategoryQuery && appEntry.category === 'browser') {
    scores.push(96);
  }

  return Math.max(0, ...scores);
}

function isLikelyAppContainerDirectory(name, query) {
  const normalizedName = normalizeSearchText(name);
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedName) {
    return false;
  }

  return Boolean(
    normalizedQuery && (
      normalizedName.includes(normalizedQuery)
      || normalizedQuery.includes(normalizedName)
      || scoreAppNameMatch(name, query) >= 45
    ),
  ) || /^(?:program files|program files \(x86\)|games?|apps?|applications?|launchers?|tencent|riot games|steam|steamapps|steamlibrary|epic games|netease|mihoyo|hoyoplay|bilibili|wegame)$/iu.test(name);
}

module.exports = { normalizeSearchText, isUninstaller, scoreAppNameMatch, scoreAskedName, isBrowserCategoryQuery, uniquePaths, uniqueCaseInsensitive, normalizeAliasList, scoreRememberedAppMatch, scoreIndexedAppMatch, isLikelyAppContainerDirectory };
