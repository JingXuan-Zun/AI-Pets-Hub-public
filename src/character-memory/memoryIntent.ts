// Whether the user asks to remember or to forget something — one place for all memory kinds
// (audit 12-01 item 11, 2026-12-03). Three copies used to differ: the knowledge-memory mode missed
// "忘了吧" (it waited three turns), the memory every character shares missed "你们都知道一下", and
// "你还记得吗" (a question) counted as a request to remember.
//
// This only decides whether to check right away; what is remembered or forgotten is still the
// model's judgement (and the user approves new memories).

export type MemoryIntent = 'remember' | 'forget' | null;

const FORGET = /忘掉|忘了吧|忘了它|忘记它|忘记这|别记|不要记|不用记|删掉这条记忆|别再记着|forget/iu;
// "你还记得吗""记得不" ask a question; "记得提醒我""记得带伞" ask her to remember.
const QUESTION = /(?:还记得|记不记得|记得(?:吗|么|不|没|嘛))/u;
const REMEMBER = /记住|记得|别忘|不要忘|记下|记一下|记好|帮我记|给我记|记着|(?:你们|大家)(?:都|也)?(?:知道一下|记|听好)|告诉(?:大家|你们|其他人)|remember|don'?t forget/iu;

export function classifyMemoryIntent(text: string): MemoryIntent {
  const value = text ?? '';
  if (FORGET.test(value)) return 'forget';
  if (REMEMBER.test(value.replace(QUESTION, ''))) return 'remember';
  return null;
}
