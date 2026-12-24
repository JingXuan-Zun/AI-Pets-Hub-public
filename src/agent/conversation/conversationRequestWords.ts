// Reading the wording: what the user's message seems to ask for, and what her reply claims. The
// words only decide whether to look closer (a second look, thinking first, reading the windows
// beforehand); what to do stays her decision. Tests: conversation-loop, quick-reply and
// capability-gaps smokes.

const ACTION_REQUEST = /(?:记一下|记下来|打开|关掉|关闭|关了|启动|运行|安装|卸载|搜索|搜一下|搜搜|查一下|查查|查询|上网|网上|浏览器|截图|截个图|新建|创建|删除|删掉|重命名|改名|整理|移到|挪到|放到|拖到|移动|保存|输入|写上|写进|写入|发给|发送|下载|提醒我|定个|锁屏|最小化|最大化|置顶|截屏|录屏|录下来|解压|压缩|清空|打印|勿扰|飞行模式|下一首|上一首|切歌|强制结束|设成|设为|设置成|改成|改回|调成|调到|切换|换成|播放|暂停|看看我|看一下我|读一下|算一下|发我|发张|发几张|来张|来几张|找.{0,12}?(?:图|照片|壁纸)|(?:图|照片|壁纸)(?:发|给)我|帮我(?:把|开|关|查|找|搜|建|写|改|设|记|算|截|发|装|看|弄|整|移|挪|放|订|定))/u;

/** A request for the future ("以后…", "用完记得关"): a promise needs a tool or setting behind it. */
const STANDING_REQUEST = /(?:以后|今后|下次|下回|每次|每回|每当|之后都|从现在起|从今天起)|(?<![还不])记得(?![吗嘛不啊])|别忘了|不要忘了|(?:用完|做完|看完|弄完|结束)(?:了|之?后)?(?:要|记得|就|把|帮|再|都)/u;

// Which messages may be answered without the model thinking first (2026-12-22; 1.7–2.2 s → about
// 0.8 s to the first word). Without thinking she skips tools: "来点音乐", "别乱跑了" and "换个人来聊"
// were only talked about, and for a question about the past she does not look through the chat
// history. So only what is clearly small talk goes quickly; anything unclear thinks as before,
// which costs a second, never a missed action.
const SMALL_TALK = /我|咱|哈哈|嘿嘿|呜|唉|哎|早安|晚安|[早中下晚][上午]好|在吗|在不在|你好|嗨|今天|今晚|周末|刚|觉得|感觉|喜欢|讨厌|想你|爱你|开心|高兴|难过|累|困|饿|烦|无聊|好看|好吃|可爱|漂亮|厉害|真|太|你(?:说|会|想|怎么看)/u;
const GREETING = /^(?:在吗|在不在|在么|你好|早|早安|晚安|嗨|哈喽|hi|hello)[呀啊哦呢~～！!？?。\s]*$/iu;
/** A clause that starts like an order, or something wanted from her, wherever it stands. */
const ORDER = /(?:^|[，,。！!？?；;、\s])(?:那|请|快|就|先|你|再|都|还是|麻烦)*(?:来|放|别|不要|不许|不准|换|把|给|帮|去|让|叫|停|关|开|记|过来|过去|倒计时|唱|画|写|发|拿|看|查|找|读|念|翻译|教|定|订|设|调|改|切|跟|走|躲|站|坐|跳|回|做|弄|用)|安静|闭嘴|(?:叫|喊|通知|告诉|给|帮|提醒)我|我(?:想|要|想要)(?:听|看|玩|用|买|去|查|找|换|改|让|把)/u;
/** "音量小一点", "回复短一点": a setting, asked without any word from ACTION_REQUEST. */
const ADJUST_REQUEST = /静音|锁屏|锁上|[上下]一[首曲个]|切歌|太[亮暗吵]|刺眼|卡死|卡住|没反应|没响应|换成?(?:耳机|音箱|音响)|调(?:大|小|高|低|亮|暗|快|慢)|(?:音量|声音|亮度|字|字体|语速|说话|讲话|回复|回答|气泡|窗口|个头).{0,6}(?:大|小|高|低|快|慢|短|长|亮|暗|轻|响)(?:一)?(?:点|些)/u;
const QUESTION = /[?？]|[吗呢么]|什么|谁|哪|几|多少|多[高大久远长重]|怎么|为什么|为啥|咋|是不是|有没有|会不会|能不能|来着|(.)不\1/u;
const PAST_OR_USER_FACT = /记得|忘了|忘记|上次|上回|之前|以前|从前|昨天|前天|刚才|刚刚|那次|那天|后来|说过|聊过|提过|答应|来着|我(?:的|们|家|妈|爸|姐|妹|哥|弟|同事|朋友|室友|老婆|老公|最|在|是|叫|住|用|有|要|该|今天|明天|现在|喜欢|怕)/u;
const LIVE_FACT = /天气|气温|温度|新闻|价格|多少钱|行情|股|汇率|比分|比赛|最新|几点|几号|星期几|版本|上映|更新/u;

/** Clearly small talk (see SMALL_TALK): the first round may skip the model's thinking. */
export function mayAnswerQuickly(request: string | undefined) {
  const text = (request ?? '').trim();
  if (GREETING.test(text)) return true;
  if (!SMALL_TALK.test(text) || ORDER.test(text) || ADJUST_REQUEST.test(text) || LIVE_FACT.test(text)) return false;
  // A question goes quickly only when it asks for her own view; the past and facts about the user do not.
  if (QUESTION.test(text) && !text.includes('你')) return false;
  if (PAST_OR_USER_FACT.test(text) && (QUESTION.test(text) || text.includes('你'))) return false;
  return !looksLikeActionRequest(text) && !looksLikeStandingRequest(text);
}

/** The message asks for something from now on (see STANDING_REQUEST). */
export function looksLikeStandingRequest(request: string | undefined) {
  return STANDING_REQUEST.test(request ?? '');
}

/** The message reads like a request to do or look up something (see ACTION_REQUEST). */
export function looksLikeActionRequest(request: string | undefined) {
  return ACTION_REQUEST.test(request ?? '');
}

// Audit 12-01 item 7: the request words miss many ways of asking ("把那个窗口弄没""声音小点""给我放
// 首歌"). The failure itself shows in HER reply: she says it is done or found while no tool ran. So
// that also earns the second look, whatever the user's words were.
const CLAIMS_DONE = /(?:好啦|好了|搞定|完成了|做好了|弄好了|弄完了|办好了|放好了|设好了|改好了|调好了|关掉了|关好了|关上了|打开了|开好了|放上了|记下了|记好了|记住了|发给你了|发你了|发过去了|查到了|找到了|搜到了|已经(?:帮你|给你|替你)?[^，。！？\n]{0,12}(?:了|好)|(?:帮|给|替)你[^，。！？\n]{1,12}(?:了|好))/u;

/** Her reply says something was done or found (see CLAIMS_DONE). */
export function claimsSomethingDone(reply: string | undefined) {
  return CLAIMS_DONE.test(reply ?? '');
}
