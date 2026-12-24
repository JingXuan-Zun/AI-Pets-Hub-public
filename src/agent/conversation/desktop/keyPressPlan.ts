// How press_keys reads its keys. SendKeys ("^c", "{ENTER}") knows no Windows key and cannot hold a
// key down, so "win+d" and "按住空格三秒" were impossible (12-25). Written with names and "+", a
// combination without the Windows key becomes SendKeys again, so the rules about risky keys
// (Alt+F4, Delete, Enter after typing) see it the same way however it was written.

export type KeyPressPlan =
  | { keys: string; kind: 'send' }
  | { holdMs: number; keys: string; kind: 'hold'; names: string }
  | { harmless: boolean; holdMs?: number; keys: string; kind: 'windows' };

const MODIFIERS: Record<string, string> = { alt: '%', control: '^', ctrl: '^', shift: '+' };
const NAMED_KEYS: Record<string, string> = {
  backspace: '{BACKSPACE}', delete: '{DELETE}', down: '{DOWN}', end: '{END}', enter: '{ENTER}', esc: '{ESC}', escape: '{ESC}', home: '{HOME}', left: '{LEFT}',
  pagedown: '{PGDN}', pageup: '{PGUP}', pgdn: '{PGDN}', pgup: '{PGUP}', right: '{RIGHT}', space: ' ', tab: '{TAB}', up: '{UP}',
};
/** 空格 → space: the names people say. */
const SPOKEN: Record<string, string> = { del: 'delete', return: 'enter', windows: 'win', 上: 'up', 下: 'down', 右: 'right', 回车: 'enter', 左: 'left', 空格: 'space' };
/** Windows shortcuts that only show or arrange something. */
const HARMLESS_WITH_WIN = /^win(?:\+(?:shift|ctrl))?(?:\+(?:d|m|a|n|p|e|i|v|h|k|s|t|z|w|tab|home|space|left|right|up|down|\.|,))?$/u;
const MAX_HOLD_SECONDS = 10;

function parts(keys: string) {
  const names = keys.trim().toLowerCase().split(/\s*\+\s*/u).map((name) => SPOKEN[name] ?? name);
  return names.every((name) => name in MODIFIERS || name in NAMED_KEYS || name === 'win' || /^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/u.test(name)) ? names : null;
}

function toSendKeys(names: string[]) {
  const modifiers = names.filter((name) => name in MODIFIERS).map((name) => MODIFIERS[name]).join('');
  const rest = names.filter((name) => !(name in MODIFIERS)).map((name) => NAMED_KEYS[name] ?? (/^f\d/u.test(name) ? `{${name.toUpperCase()}}` : name));
  return rest.length ? `${modifiers}${rest.length > 1 ? `(${rest.join('')})` : rest[0]}` : null;
}

/** null: nothing to press; a string: what is wrong with the keys. */
export function planKeyPress(raw: string, holdSeconds = 0): KeyPressPlan | string | null {
  const keys = raw.trim();
  if (!keys) return null;
  const names = parts(keys);
  if (holdSeconds > 0) {
    if (!names) return '要按住的键写名字，用 + 连起来，例如 “w+shift”“space”。';
    const holdMs = Math.round(Math.min(MAX_HOLD_SECONDS, Math.max(0.1, holdSeconds)) * 1000);
    if (names.includes('win')) return { harmless: false, holdMs, keys: names.join('+'), kind: 'windows' };
    return { holdMs, keys: toSendKeys(names) ?? names.join('+'), kind: 'hold', names: names.join('+') };
  }
  if (names?.includes('win')) return { harmless: HARMLESS_WITH_WIN.test(names.join('+')), keys: names.join('+'), kind: 'windows' };
  // "ctrl+shift+esc" and the like; one plain letter stays what it is.
  // “5+3” typed into a calculator is a sum, not a combination.
  const combination = names?.some((name) => name in MODIFIERS) ? toSendKeys(names) : null;
  if (combination) return { keys: combination, kind: 'send' };
  return names?.length === 1 && names[0].length > 1 && names[0] in NAMED_KEYS ? { keys: NAMED_KEYS[names[0]], kind: 'send' } : { keys, kind: 'send' };
}
