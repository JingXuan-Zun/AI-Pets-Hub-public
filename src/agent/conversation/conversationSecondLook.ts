import { claimsSomethingDone, looksLikeActionRequest, looksLikeStandingRequest } from './conversationRequestWords';

// "Says done, did nothing" (benchmark 2026-11-11): asked to close Notepad she answered "关掉啦" and
// asked to look something up she gave a version number, both without a single tool call. It
// happens now and then whatever the rules say, and with no tool call there is no check and no task
// card either. So when the user's message reads like a request to do or look up something and the
// reply used no tool, she is asked once more, out of the user's sight: act now, or say 不用.
// The words only decide whether to ask again; what to do stays her decision.
const SECOND_LOOK = '【系统提示，用户看不到这条】你刚才的回复没有调用任何工具。如果用户这条消息是要你在电脑上做事、查东西、改设置或记东西，那么到现在什么都还没有发生：现在就调用工具真正去做，做完用一两句话如实告诉用户（刚才说早了就直接承认）。如果用户只是在聊天、确实不需要任何工具，只回复两个字：不用。';

// A standing request (12-03, user: "用完浏览器记得关" got "知道了" with no way to do it). A promise
// with no tool behind it is the failure, so such a message also earns the second look, and that
// look asks her to check her tools and settings before promising.
const STANDING_SECOND_LOOK = '【系统提示，用户看不到这条】用户这条像是一个长期要求（以后/每次/用完记得……），你的回复没有调用任何工具。答应之前先核对你能不能做到：设置里有对应的开关就用 settings.find / settings.set 直接改好；有现成的工具能做到，就说清楚以后会用哪个工具去做；工具和设置都做不到，就调用 abilities.note_missing 记下来，然后老实告诉用户你现在做不到、缺的是什么。不要只说“知道了/好的/下次会”。如果用户其实不是在提要求、只是在聊天，只回复两个字：不用。';

/** What to ask her once more after a reply that used no tool; null when the reply is fine as it is. */
export function secondLookQuestion(request: string | undefined, reply: string) {
  if (looksLikeStandingRequest(request)) return STANDING_SECOND_LOOK;
  return looksLikeActionRequest(request) || claimsSomethingDone(reply) ? SECOND_LOOK : null;
}
