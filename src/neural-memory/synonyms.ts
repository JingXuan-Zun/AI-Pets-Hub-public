// Everyday synonyms for recall (living brain, 12-01). The user says "睡不着", her memory says "失眠":
// keyword recall missed it (most remaining misses in the recall bench). No model, no network:
// a small table of words that MEAN THE SAME in daily talk — not things that are merely related
// (咖啡 and 失眠 are related; that is what learned links are for). Each word is searched on its own
// and its hits count a little less than the user's own words (neuralActivity.ts).

/** Each group: words that mean the same thing in everyday talk. Keep groups tight. */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  // Sleep
  ['失眠', '睡不着', '睡不好', '难以入睡', '整夜没睡'],
  ['熬夜', '通宵', '晚睡', '夜猫子'],
  ['困', '犯困', '想睡', '没睡醒', '瞌睡'],
  ['做噩梦', '噩梦', '恶梦'],
  // Health
  ['感冒', '着凉', '伤风'],
  ['发烧', '发热', '高烧', '低烧'],
  ['生病', '病了', '不舒服', '身体不好'],
  ['头疼', '头痛'],
  ['胃疼', '胃痛', '胃不舒服', '胃病'],
  ['肚子疼', '肚子痛', '拉肚子', '腹泻'],
  ['牙疼', '牙痛', '牙不舒服'],
  ['腰疼', '腰痛', '腰酸'],
  ['看病', '看医生', '去医院', '就医'],
  ['吃药', '服药'],
  ['减肥', '瘦身', '减重'],
  ['健身', '撸铁', '去健身房'],
  ['跑步', '夜跑', '晨跑', '慢跑'],
  // Mood
  ['难过', '伤心', '难受', '心里不好受', '委屈'],
  ['开心', '高兴', '快乐', '心情好'],
  ['生气', '发火', '恼火', '气死'],
  ['烦', '烦躁', '心烦', '烦死了'],
  ['压力大', '压力好大', '焦虑', '紧张'],
  ['累', '好累', '疲惫', '累死', '没力气'],
  ['孤独', '寂寞'],
  ['无聊', '没意思', '好闲'],
  ['想你', '想念', '思念'],
  // Work and study
  ['加班', '加夜班', '留下来干活'],
  ['上班', '工作', '打工', '上工'],
  ['辞职', '离职', '不干了', '跳槽', '换工作'],
  ['老板', '领导', '上司'],
  ['同事', '工友'],
  ['开会', '例会', '会议'],
  ['考试', '考', '测验'],
  ['复习', '备考', '温书'],
  ['作业', '功课'],
  ['毕业论文', '论文'],
  // Food and drink
  ['吃饭', '用餐', '干饭'],
  ['早饭', '早餐', '早点'],
  ['午饭', '午餐'],
  ['晚饭', '晚餐'],
  ['宵夜', '夜宵'],
  ['外卖', '点外卖', '叫外卖'],
  ['奶茶', '珍珠奶茶'],
  ['咖啡', '拿铁', '美式', '冰美式', '卡布奇诺'],
  ['火锅', '涮锅'],
  ['零食', '小吃'],
  ['饿', '饿了', '肚子饿'],
  // Home and family
  ['妈妈', '老妈', '母亲', '我妈'],
  ['爸爸', '老爸', '父亲', '我爸'],
  ['爸妈', '父母', '家里人', '家人'],
  ['弟弟', '老弟'],
  ['妹妹', '老妹'],
  ['哥哥', '老哥'],
  ['姐姐', '老姐'],
  ['奶奶', '祖母'],
  ['爷爷', '祖父'],
  ['外婆', '姥姥'],
  ['外公', '姥爷'],
  ['老家', '家乡', '故乡'],
  ['搬家', '搬走', '换房子'],
  ['打电话', '视频通话', '通电话'],
  // Pets
  ['猫', '猫咪', '小猫', '喵'],
  ['狗', '狗狗', '小狗', '汪'],
  ['打疫苗', '打针', '疫苗'],
  ['兽医', '宠物医院'],
  // Going out
  ['旅行', '旅游', '出去玩', '出游'],
  ['看电影', '电影', '去影院'],
  ['逛街', '购物', '买东西'],
  ['约会', '出去约会'],
  ['开黑', '组队', '一起打游戏'],
  ['打游戏', '玩游戏'],
  ['段位', '排位', '上分'],
  // Money
  ['没钱', '穷', '吃土', '月光'],
  ['工资', '薪水', '发薪'],
  // Promises and time
  ['生日', '过生日', '寿辰'],
  // No day words (周末/周六…): a time is not a topic, and they pulled in every weekend memory (bench 12-01).
  ['早睡', '早点睡', '十二点前睡'],
  ['戒烟', '不抽烟', '不吸烟'],
];

const BY_WORD = new Map<string, readonly string[]>();
for (const group of SYNONYM_GROUPS) for (const word of group) BY_WORD.set(word, group);

/**
 * Words with the same meaning as something the user said, that the message does not already contain.
 * Longest matches first; a one-character word ("困", "猫") only counts when the message is short or
 * the character stands apart, so "困难" does not become "想睡".
 */
export function synonymExpansions(text: string): string[] {
  const message = text.normalize('NFKC');
  const found = new Set<string>();
  const words = [...BY_WORD.keys()].sort((left, right) => right.length - left.length);
  let rest = message;
  for (const word of words) {
    if (!rest.includes(word)) continue;
    if (word.length === 1 && !standsApart(rest, word)) continue;
    for (const other of BY_WORD.get(word)!) if (other !== word && !message.includes(other)) found.add(other);
    rest = rest.split(word).join(' '); // a longer word claims its characters ("睡不着" before "困")
  }
  return [...found].filter((word) => word.length >= 2);
}

/** A single character used as a word: next to punctuation, space, the message edge, or 了/啊/死. */
function standsApart(text: string, char: string) {
  const index = text.indexOf(char);
  const after = text[index + 1] ?? '';
  return !after || /[\s\p{P}了啊呀死吗呢吧啦]/u.test(after);
}

/**
 * One-character words recall may search on their own (keyword search needs 2+ characters, so
 * "猫咪" never found "橘猫"). Only nouns that rarely hide inside unrelated words — not 困 (困难).
 */
const SINGLE_CHAR_NOUNS = new Set(['猫', '狗']);

/** One-character same-meaning nouns for what the user said (e.g. 猫咪 → 猫), not already in the message. */
export function singleCharExpansions(text: string): string[] {
  const message = text.normalize('NFKC');
  const found = new Set<string>();
  for (const [word, group] of BY_WORD) {
    if (word.length < 2 || !message.includes(word)) continue;
    // "猫咪" contains 猫 but searching 猫咪 never finds 橘猫: only skip it when said on its own.
    const rest = message.split(word).join(' ');
    for (const other of group) if (other.length === 1 && SINGLE_CHAR_NOUNS.has(other) && !rest.includes(other)) found.add(other);
  }
  return [...found];
}
