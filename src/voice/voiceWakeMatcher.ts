import { polyphonic } from 'pinyin-pro';

// Wake-phrase matching on recognized text. Recognizers write names with other characters of the
// same sound ("小桃子" → "小淘紫", "阿吉" → "阿机"), so characters compare by pronunciation (any
// shared toneless reading counts); phrases of 3+ characters also tolerate one different syllable.
// Readings are folded with the usual input-method fuzzy sounds, since accents and recognizers
// blur them ("高冷" → "高能"): z/zh c/ch s/sh, l/n, h/f, and front/back nasals (en/eng, in/ing, an/ang).

const IGNORED_CHARACTERS = /[\s\p{P}\p{S}]/gu;

export function normalizeWakeText(text: string) {
  return text.replace(IGNORED_CHARACTERS, '').toLowerCase();
}

export function parseWakePhrases(raw: string, fallbackPhrase = '') {
  const phrases = raw.split(/[,，、;；\n]+/u).map(normalizeWakeText).filter((phrase) => phrase.length >= 2);
  const fallback = normalizeWakeText(fallbackPhrase);
  return phrases.length > 0 ? [...new Set(phrases)] : (fallback.length >= 2 ? [fallback] : []);
}

const readingCache = new Map<string, string[]>();

function foldFuzzySound(reading: string) {
  const initial = reading.replace(/^([zcs])h/u, '$1').replace(/^n(?!g)/u, 'l').replace(/^f/u, 'h');
  return initial.length > 2 && initial.endsWith('ng') ? initial.slice(0, -1) : initial;
}

function readingsOf(char: string) {
  let readings = readingCache.get(char);
  if (!readings) {
    readings = (polyphonic(char, { toneType: 'none', type: 'array' })[0] ?? [char])
      .map((reading) => foldFuzzySound(reading.toLowerCase()));
    readingCache.set(char, readings);
  }
  return readings;
}

export function soundsAlike(left: string, right: string) {
  if (left === right) return true;
  const rightReadings = readingsOf(right);
  return readingsOf(left).some((reading) => rightReadings.includes(reading));
}

function countMismatches(text: string[], start: number, phrase: string[]) {
  let mismatches = 0;
  for (let index = 0; index < phrase.length; index += 1) {
    if (!soundsAlike(text[start + index], phrase[index])) mismatches += 1;
  }
  return mismatches;
}

/** Endings recognizers mix up after the right start: "xiao tao" came back as "xiao tou" (12-22). */
const CONFUSED_ENDINGS = [['ao', 'ou'], ['uo', 'ou'], ['ie', 'ei'], ['ui', 'ei'], ['in', 'en'], ['un', 'en'], ['an', 'en']];
const endingsConfused = (a: string, b: string) => CONFUSED_ENDINGS.some((pair) => pair.includes(a) && pair.includes(b));

/** Sounds close to it: the same ending ("lian" / "dian"), or the same start and nearly the same ending ("xuan" / "xian"). */
export function soundsNear(left: string, right: string) {
  const split = (reading: string) => /^([zcs]h?|[bpmfdtnlgkhjqxrwy]?)(.*)$/u.exec(reading)?.slice(1) ?? ['', reading];
  return readingsOf(left).some((a) => readingsOf(right).some((b) => {
    const [initialA, finalA] = split(a);
    const [initialB, finalB] = split(b);
    if (!finalA || !finalB || !/[a-z]/u.test(a) || !/[a-z]/u.test(b)) return false;
    return finalA === finalB || (Boolean(initialA) && initialA === initialB && ((finalA.length > 1 && finalA.slice(-2) === finalB.slice(-2)) || endingsConfused(finalA, finalB)));
  }));
}

/** What may stand around a misheard name so that it is still a call. The TV says short things too
 * (3af9f4ba, 11-01): any other word next to it and only the exact name counts. */
const CALL_WORDS = /^(?:嗯|喂|哎|诶|嘿|你好|哈喽|在吗|你在吗|在不在|在么|醒醒|出来|过来|你在哪|呀|啊|吖|嘛)*$/u;

function isCallAround(text: string[], start: number, phrase: string[]) {
  const near = (at: number) => at + phrase.length <= text.length
    && phrase.every((char, index) => soundsAlike(text[at + index], char) || soundsNear(text[at + index], char));
  let rest = start + phrase.length;
  while (near(rest)) rest += phrase.length; // called twice
  return CALL_WORDS.test(text.slice(0, start).join('')) && CALL_WORDS.test(text.slice(rest).join(''));
}

export interface WakeMatch {
  phrase: string;
  /** What the user said after the wake phrase, to be sent as the first message (may be empty). */
  remainder: string;
}

/** How many characters (“嗯”“那个”) may come before a call that has one misheard syllable. */
const MAX_FUZZY_WAKE_START = 2;

/** `allowMisheard` false: only when every syllable sounds right. */
export function matchWakePhrase(transcript: string, phrases: string[], allowMisheard = true): WakeMatch | null {
  const chars = Array.from(transcript);
  const normalizedChars = chars.map((char) => normalizeWakeText(char));
  const compactIndexes: number[] = [];
  normalizedChars.forEach((char, index) => {
    if (char) compactIndexes.push(index);
  });
  const compact = compactIndexes.map((index) => normalizedChars[index]);

  for (const phrase of phrases) {
    const phraseChars = Array.from(phrase);
    for (let start = 0; start + phraseChars.length <= compact.length; start += 1) {
      // One misheard syllable is forgiven only where a call starts (“嗯，小X恋…”): inside a long
      // stretch of other people's talk or a video, “小X恋” turns up by chance and woke her up.
      const allowed = allowMisheard && phraseChars.length >= 3 && start <= MAX_FUZZY_WAKE_START ? 1 : 0;
      // Two-syllable names had to be heard perfectly, so one blurred sound meant no answer (12-22:
      // "唤醒七八次都不一定能回复我"). In a short call at its start, one of the two may be near.
      const nearCall = allowMisheard && phraseChars.length === 2 && start <= MAX_FUZZY_WAKE_START
        && isCallAround(compact, start, phraseChars)
        && phraseChars.every((char, index) => soundsAlike(compact[start + index], char) || soundsNear(compact[start + index], char))
        && countMismatches(compact, start, phraseChars) === 1;
      if (nearCall || countMismatches(compact, start, phraseChars) <= allowed) {
        const lastOriginalIndex = compactIndexes[start + phraseChars.length - 1];
        const remainder = chars.slice(lastOriginalIndex + 1).join('').replace(/^[\s\p{P}]+/u, '').trim();
        return { phrase, remainder };
      }
    }
  }
  return null;
}
