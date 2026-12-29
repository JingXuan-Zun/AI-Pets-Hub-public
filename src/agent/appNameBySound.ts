import { desktopPetShellRuntime } from '../desktopShellRuntime';
import { soundsAlike, soundsNear } from '../voice/voiceWakeMatcher';

// A program's name as speech recognition wrote it (12-28). The model puts well-known names right by
// itself ("威信" → 微信, 14 of 18 tried); a rare one ("灾饿浩劫") it does not know, and she went
// through folders for twenty seconds. The names of the programs on this computer settle it.

/** Letters read out in Chinese: "悠悠加速器" is UU加速器, "扣扣" is QQ. */
const LETTER_SOUNDS: Record<string, string[]> = { q: ['扣', '秋'], u: ['优'] };
const DIGITS: Record<string, string> = { 0: '零', 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九' };
/** Entries next to a program that are not the program. */
const NOT_THE_PROGRAM = /卸载|uninst|网站|官网|帮助|文档|说明|修复|更新|设置向导|有限公司|反馈|\breadme\b|\bhelp\b/iu;

const charsOf = (name: string) => Array.from(name.normalize('NFKC').toLowerCase()
  .replace(/\s*-\s*快捷方式$/u, '').replace(/\.(?:exe|lnk|bat|url)$/u, '')
  .replace(/[\s\p{P}\p{S}]/gu, ''));

const spoken = (char: string) => [DIGITS[char] ?? char, ...(LETTER_SOUNDS[char] ?? [])];
const alike = (left: string, right: string) => spoken(left).some((a) => spoken(right).some((b) => a === b || (/[\u4e00-\u9fff]/u.test(a) && /[\u4e00-\u9fff]/u.test(b) && soundsAlike(a, b))));

/** How well the heard name fits from `start` on: every sound the same (0), one of four or more only near (1), or not at all. */
function misfits(heard: string[], name: string[], start: number) {
  let near = 0;
  for (let index = 0; index < heard.length; index += 1) {
    if (alike(heard[index], name[start + index])) continue;
    if (heard.length < 4 || near > 0 || !soundsNear(heard[index], name[start + index])) return null;
    near += 1;
  }
  return near;
}

export interface NameBySound {
  name: string;
  /** The whole name, or all of it up to a version number: safe to open without asking. */
  sure: boolean;
}

/** Names on this computer that sound like the one heard, the closest first. */
export function namesBySound(heard: string, names: string[]): NameBySound[] {
  const query = charsOf(heard);
  // One sound, or a name in Latin letters only, fits too much; the model reads those better.
  if (query.length < 2 || !query.some((char) => /[\u4e00-\u9fff]/u.test(char))) return [];
  const found = names.flatMap((name) => {
    if (NOT_THE_PROGRAM.test(name)) return [];
    const chars = charsOf(name);
    let best: { misfit: number; start: number } | null = null;
    for (let start = 0; start + query.length <= chars.length; start += 1) {
      const misfit = misfits(query, chars, start);
      if (misfit !== null && (!best || misfit < best.misfit)) best = { misfit, start };
    }
    if (!best) return [];
    const rest = chars.slice(best.start + query.length).join('');
    const whole = best.start === 0 && /^[\d.a-z]*$/u.test(rest);
    return [{ extra: chars.length - query.length, misfit: best.misfit, name, sure: whole && query.length >= 2 }];
  }).sort((left, right) => Number(right.sure) - Number(left.sure) || left.misfit - right.misfit || left.extra - right.extra);
  const seen = new Set<string>();
  return found.filter(({ name }) => { const key = charsOf(name).join(''); if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, 5).map(({ name, sure }) => ({ name, sure }));
}

/** Programs whose whole name is a part of what was asked for ("QQ" in "QQ音乐"): another program, but worth a mention. */
export function namesInside(asked: string, names: string[]) {
  const wanted = charsOf(asked).join('');
  return [...new Set(names.filter((name) => { const own = charsOf(name).join(''); return own.length >= 2 && own !== wanted && !NOT_THE_PROGRAM.test(name) && wanted.includes(own); }))].slice(0, 2);
}

/** The one it must be; null when none or several fit. */
export function oneNameBySound(heard: string, names: string[]) {
  const sure = namesBySound(heard, names).filter((found) => found.sure);
  return sure.length === 1 ? sure[0].name : null;
}

/** What she could open under this name, without opening anything: as written, else by sound. */
export async function openableByName(name: string): Promise<string[]> {
  try {
    const look = await desktopPetShellRuntime.launchLocalApp({ lookOnly: true, query: name });
    if (look?.ok && look.matches?.length) return [...new Set(look.matches.map((match) => match.name).filter((found) => !NOT_THE_PROGRAM.test(found)))].slice(0, 3);
    return namesBySound(name, look?.names ?? []).map((found) => found.name).slice(0, 3);
  } catch {
    return [];
  }
}
