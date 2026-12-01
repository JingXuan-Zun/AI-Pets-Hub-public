// Built-in Windows apps are registered under English names on many systems ("Notepad",
// Microsoft.WindowsNotepad_…!App), so asking for “记事本” matched nothing and the character fell
// back to a shell command — which needs the user's permission and cost several extra rounds.
// Keyed by the package family prefix of the AppID (before “_”) or the executable name.
// The lists live in windowsAppAliases.json, shared with the renderer (audit 12-01, item 3).
const ALIASES = require('./windowsAppAliases.json');
const CHINESE_ALIASES_BY_APP = ALIASES.chineseByApp;

// Start-menu shortcuts carry the English display name instead ("Task Manager.lnk").
const APP_KEY_BY_ENGLISH_NAME = ALIASES.appByEnglishName;

function resolveAppAliasKey(appIdOrPath) {
  const value = String(appIdOrPath || '').trim().toLowerCase();
  if (!value) return '';
  if (value.includes('!')) return value.split('!')[0].split('_')[0];
  return value.split(/[\/]/u).pop() || '';
}

/** Chinese names for a built-in Windows app, from its AppID, executable path or English name. */
function resolveChineseAppAliases(appIdOrPath, displayName = '') {
  const byId = CHINESE_ALIASES_BY_APP[resolveAppAliasKey(appIdOrPath)];
  if (byId) return byId;
  const nameKey = APP_KEY_BY_ENGLISH_NAME[String(displayName || '').trim().toLowerCase()];
  return (nameKey && CHINESE_ALIASES_BY_APP[nameKey]) || [];
}

// What the window of each app is called in English: its process name and usual title word.
// Used the other way round: “记事本” finds the window titled “*笔记 - Notepad” (benchmark
// 2026-11-05: move_window “记事本” found nothing once the title had changed).
const WINDOW_WORDS_BY_APP = ALIASES.windowWordsByApp;
const SAME_APP_KEYS = ALIASES.sameAppKeys;

/** English window words for a Chinese app name (“记事本” → Notepad); empty when it is not one. */
function resolveWindowQueryAliases(query) {
  const wanted = String(query || '').replace(/\s+/gu, '').toLowerCase();
  if (!wanted) return [];
  const words = [];
  for (const [key, names] of Object.entries(CHINESE_ALIASES_BY_APP)) {
    if (!names.some((name) => name.replace(/\s+/gu, '').toLowerCase() === wanted)) continue;
    words.push(...(WINDOW_WORDS_BY_APP[SAME_APP_KEYS[key] || key] || []));
  }
  return [...new Set(words)];
}

module.exports = { resolveChineseAppAliases, resolveWindowQueryAliases };
