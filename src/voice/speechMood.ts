// Her tone of voice per sentence: 13 moods instead of the 4 body actions (开心/难过/睡/吃).
// The body action stays as it is; the mood picks the voice pack's reference clip and the Live2D
// expression. A pack or model that lacks a mood falls back along `voice` / `live2d` to the nearest one.
// Cues come from what she writes: 【情绪:害羞】 markers and stage directions like （脸红着低下头）.
// Those are cut out before speaking, so the reply tracker reads them from the raw stream first.

export type SpeechMood =
  | 'neutral' | 'happy' | 'shy' | 'surprised' | 'hopeful' | 'tender' | 'pouty'
  | 'worried' | 'sad' | 'angry' | 'serious' | 'scared' | 'sleepy';

type MoodDefinition = {
  id: SpeechMood;
  label: string;
  /** Words that name this mood in a marker or a stage direction; longer matches win. */
  aliases: string[];
  /** Voice pack emotion keys to try in order (neutral is always the last resort). */
  voice: string[];
  /** Live2D expression names to try in order. */
  live2d: string[];
};

export const SPEECH_MOODS: MoodDefinition[] = [
  { id: 'neutral', label: '平静', aliases: ['平静', '平常', '淡定', '冷静', 'neutral', 'calm'], voice: ['neutral'], live2d: [] },
  { id: 'happy', label: '开心', aliases: ['开心', '高兴', '快乐', '愉快', '欢快', '喜悦', '大笑', '微笑', '笑眯眯', '笑盈盈', '笑吟吟', '偷笑', '嘻嘻', '哈哈', '乐呵呵', '眉眼弯弯', '得意', 'happy', 'joy', 'smile'],
    voice: ['happy'], live2d: ['happy', 'smile', 'Happy', 'Smile', '开心', '微笑'] },
  { id: 'shy', label: '害羞', aliases: ['害羞', '羞涩', '羞赧', '羞红', '脸红', '红着脸', '红了脸', '泛红', '脸上发烫', '脸颊发烫', '耳根发烫', '脸颊泛红', '耳尖发烫', '不好意思', '扭捏', '腼腆', 'shy', 'blush'],
    voice: ['shy', 'happy'], live2d: ['shy', 'blush', 'Shy', 'Blush', '害羞', '脸红'] },
  { id: 'surprised', label: '惊讶', aliases: ['惊讶', '吃惊', '诧异', '惊喜', '愣住', '一愣', '怔住', '瞪大眼', 'surprised', 'surprise'],
    voice: ['surprised', 'happy'], live2d: ['surprised', 'surprise', 'Surprised', 'Surprise', '惊讶'] },
  { id: 'hopeful', label: '期待', aliases: ['期待', '期盼', '盼着', '憧憬', '向往', '雀跃', '眼巴巴地望', '满怀希望', 'hopeful', 'expectant'],
    voice: ['hopeful', 'happy'], live2d: ['hopeful', 'excited', 'Excited', '期待', 'happy', 'smile'] },
  { id: 'tender', label: '温柔', aliases: ['温柔', '温软', '柔声', '轻声', '满足', '安心', '欣慰', '宠溺', '怜爱', '慈爱', '柔和', 'tender', 'gentle', 'content'],
    voice: ['tender', 'neutral'], live2d: ['tender', 'gentle', 'Gentle', '温柔', 'smile'] },
  { id: 'pouty', label: '嗔怪', aliases: ['嗔怪', '嗔', '撒娇', '撅嘴', '嘟嘴', '鼓起腮', '哼', '赌气', '埋怨', '傲娇', '娇嗔', '白了一眼', 'pout', 'pouty'],
    voice: ['pouty', 'shy', 'happy'], live2d: ['pout', 'pouty', 'Pout', '嘟嘴', '生气', 'angry'] },
  { id: 'worried', label: '担心', aliases: ['担心', '担忧', '忧心', '心疼', '着急', '不放心', '关切', '皱眉', '蹙眉', 'worried', 'concerned'],
    voice: ['worried', 'sad'], live2d: ['worried', 'Worried', 'troubled', '担心', 'sad'] },
  { id: 'sad', label: '难过', aliases: ['难过', '伤心', '失落', '委屈', '沮丧', '低落', '失望', '哽咽', '泪汪汪', '眼眶发红', '眼眶泛红', '眼圈泛红', '眼圈发红', '哭', '垂头丧气', 'sad', 'cry'],
    voice: ['sad'], live2d: ['sad', 'cry', 'Sad', 'Cry', '难过', '哭'] },
  { id: 'angry', label: '生气', aliases: ['生气', '恼怒', '愤怒', '发火', '恼火', '气鼓鼓', '炸毛', '不满', '瞪', 'angry', 'mad'],
    voice: ['angry', 'serious', 'sad'], live2d: ['angry', 'Angry', 'mad', '生气'] },
  { id: 'serious', label: '认真', aliases: ['认真', '严肃', '郑重', '威严', '正色', '严厉', '坚决', '沉下脸', '板起脸', 'serious', 'stern'],
    voice: ['serious', 'neutral'], live2d: ['serious', 'Serious', 'stern', '认真', '严肃'] },
  { id: 'scared', label: '害怕', aliases: ['害怕', '恐惧', '紧张', '不安', '慌张', '惊慌', '发抖', '瑟缩', 'scared', 'afraid', 'nervous'],
    voice: ['scared', 'worried', 'sad'], live2d: ['scared', 'fear', 'Scared', '害怕', 'sad'] },
  { id: 'sleepy', label: '困倦', aliases: ['困倦', '犯困', '困', '打哈欠', '哈欠', '揉眼', '迷迷糊糊', '睡眼惺忪', '昏昏欲睡', 'sleepy', 'tired'],
    voice: ['sleepy', 'neutral'], live2d: ['sleepy', 'sleep', 'Sleep', 'Sleeping', '困'] },
];

const MOOD_BY_ID = new Map(SPEECH_MOODS.map((mood) => [mood.id, mood]));
const ALIASES = SPEECH_MOODS
  .flatMap((mood) => mood.aliases.map((alias) => ({ alias: alias.toLowerCase(), mood: mood.id })))
  .sort((left, right) => right.alias.length - left.alias.length);
/** In spoken words (not stage directions) only clear, longer words count: "笑" or "困" in a sentence say little. */
const SPOKEN_ALIASES = ALIASES.filter((entry) => entry.alias.length >= 2 && !/^[a-z]+$/u.test(entry.alias));
const CUE_REGEX = /[（(［\[【]([^（）()［\]【】]{1,48})[）)］\]】]/gu;
const MARKER_VALUE_REGEX = /^\s*(?:情绪|语气|心情|表情|动作|状态|mood|emotion|expression|action)\s*[:：]\s*(.+)$/iu;
const BODY_ACTION_MOOD: Record<string, SpeechMood> = { HAPPY: 'happy', SAD: 'sad', SLEEPING: 'sleepy', EATING: 'happy' };

export function isSpeechMood(value: unknown): value is SpeechMood {
  return typeof value === 'string' && MOOD_BY_ID.has(value as SpeechMood);
}

export function speechMoodLabel(mood: SpeechMood) {
  return MOOD_BY_ID.get(mood)?.label ?? mood;
}

function moodInText(text: string, aliases: typeof ALIASES): SpeechMood | null {
  const lowered = text.toLowerCase();
  // 别/不要/不用 + mood word is telling someone not to feel it, not feeling it.
  for (const { alias, mood } of aliases) {
    const at = lowered.indexOf(alias);
    if (at < 0) continue;
    if (/(?:别|不要|不用|不必|无需)$/u.test(lowered.slice(Math.max(0, at - 2), at))) continue;
    return mood;
  }
  return null;
}

/** Mood named by one cue: a marker value (`情绪:害羞`) or a stage direction (`脸红着低下头`). */
export function resolveMoodFromCue(cue: string): SpeechMood | null {
  const marker = MARKER_VALUE_REGEX.exec(cue);
  return moodInText(marker ? marker[1] : cue, ALIASES);
}

/** The last mood cue inside a piece of text (markers and bracketed stage directions). */
export function resolveLastCueMood(text: string): SpeechMood | null {
  let found: SpeechMood | null = null;
  for (const match of String(text ?? '').matchAll(CUE_REGEX)) {
    found = resolveMoodFromCue(match[1] ?? '') ?? found;
  }
  return found;
}

/**
 * Mood for one spoken segment: a cue she wrote earlier in the reply, else a cue or a clear mood word
 * inside the segment, else the body action's broad mood, else neutral.
 */
export function resolveSegmentSpeechMood(
  segmentText: string,
  options: { cueMood?: SpeechMood | null; expressionAction?: string | null } = {},
): SpeechMood {
  return options.cueMood
    ?? resolveLastCueMood(segmentText)
    ?? moodInText(String(segmentText ?? '').replace(CUE_REGEX, ' '), SPOKEN_ALIASES)
    ?? (options.expressionAction ? BODY_ACTION_MOOD[options.expressionAction] : undefined)
    ?? 'neutral';
}

/** Follows the raw reply stream (before stage directions are cut out) and keeps the latest mood cue. */
export function createReplyMoodTracker() {
  let pending = '';
  let current: SpeechMood | null = null;
  return {
    observe(chunk: string) {
      pending += String(chunk ?? '');
      let consumed = 0;
      for (const match of pending.matchAll(CUE_REGEX)) {
        current = resolveMoodFromCue(match[1] ?? '') ?? current;
        consumed = (match.index ?? 0) + match[0].length;
      }
      pending = pending.slice(consumed);
      // An opening bracket never closed within 64 characters is not a cue; keep memory small.
      if (pending.length > 64) pending = pending.slice(-64);
      return current;
    },
    get current() {
      return current;
    },
  };
}

/** Voice pack emotion keys to try, best first, ending with neutral (sent as "shy,happy,neutral"). */
export function speechMoodVoiceKeys(mood: SpeechMood | null | undefined) {
  const keys = MOOD_BY_ID.get(mood ?? 'neutral')?.voice ?? ['neutral'];
  return Array.from(new Set([...keys, 'neutral']));
}

/** Live2D expression names to try for a mood (empty for neutral). */
export function speechMoodLive2DNames(mood: SpeechMood | null | undefined) {
  return mood ? MOOD_BY_ID.get(mood)?.live2d ?? [] : [];
}

/** One line for her rules: which moods she can mark. */
export function speechMoodPromptList() {
  return SPEECH_MOODS.map((mood) => mood.label).join('、');
}
