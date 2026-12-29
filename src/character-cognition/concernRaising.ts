import {
  CONCERN_LET_GO_MS,
  CONCERN_REST_MS,
  CONCERN_SAID_REST_MS,
  type CharacterCognition,
  type CognitionConcern,
  type LetGoConcern,
} from './characterCognitionTypes';

// She said it — then what?
//
// 12-28, user: "角色惦记的话题 她会一直反复连续的回复给我". On the user's own pet one concern had been
// brought up five times from 12-24 to 12-27 and was still marked as never raised: only her replies
// were looked at, not what she says on her own (a wake, a greeting, back from the web), and after a
// raise it came back three hours later, without end. Now every line of hers counts (ownLines.ts);
// what she has said rests a day; said again and still not taken up, she lets it go, and it does not
// come back in other words for a week. The user bringing it up themselves opens it again.

/** Said again within this time is still the same conversation, not another try. */
const SAME_TALK_MS = 30 * 60_000;
const TRIES = 2;
const MAX_LET_GO = 12;

const plain = (text: string) => text.replace(/[\s，。！？、,.!?~～…：:；;“”"'‘’（）()《》—-]/gu, '').toLowerCase();

function pieces(text: string) {
  const clean = plain(text);
  const found = new Set<string>();
  for (let index = 0; index + 2 <= clean.length; index += 1) found.add(clean.slice(index, index + 2));
  return found;
}

function shareOf(part: Set<string>, whole: Set<string>) {
  if (!part.size) return 0;
  let same = 0;
  part.forEach((piece) => { if (whole.has(piece)) same += 1; });
  return same / part.size;
}

type Topic = Pick<CognitionConcern, 'keywords' | 'text'>;

/**
 * Whether a line of hers is about this. Keywords are often two everyday characters, so in a longer
 * line one short word is not enough: it takes two, or wording close to the concern itself.
 * (Measured: unrelated lines share up to a quarter of a concern's wording, real ones a third and more.)
 */
export function lineIsAbout(topic: Topic, line: string) {
  const text = plain(line);
  if (!text) return false;
  const words = topic.keywords.map(plain).filter((word) => word.length >= 2 && text.includes(word));
  if (words.length >= 2 || (words.length === 1 && text.length <= 40)) return true;
  const share = shareOf(pieces(topic.text), pieces(line));
  if (words.length === 1) return share >= 0.25;
  return share >= (text.length > 300 ? 0.5 : 0.35);
}

/** The same thing in other words (the model writes a "new" concern about what she just raised). */
export function topicsAlike(left: Topic, right: Topic) {
  const words = right.keywords.map(plain);
  const shared = left.keywords.map(plain).filter((word) => word.length >= 2 && words.some((other) => other.length >= 2 && (other.includes(word) || word.includes(other))));
  if (new Set(shared).size >= 2) return true;
  const [a, b] = [pieces(left.text), pieces(right.text)];
  // A few characters overlap by chance.
  if (Math.min(a.size, b.size) < 6) return false;
  return Math.max(shareOf(a, b), shareOf(b, a)) >= 0.45;
}

/** She raised it lately (or it sat in front of her long enough): she lets it rest for now. */
export function isConcernResting(concern: CognitionConcern, now: number) {
  if (typeof concern.restUntil === 'number') return now < concern.restUntil;
  return typeof concern.mentionedAt === 'number' && now - concern.mentionedAt < CONCERN_REST_MS;
}

/** She just said it. `takenUp`: the user is talking about it too, so it is no lonely try. */
export function markSaid(concern: CognitionConcern, now: number, takenUp = false): CognitionConcern {
  const again = typeof concern.saidAt === 'number' && now - concern.saidAt < SAME_TALK_MS;
  const tries = takenUp ? 0 : (concern.tries ?? 0) + (again ? 0 : 1);
  return { ...concern, mentionedAt: now, restUntil: now + CONCERN_SAID_REST_MS, saidAt: now, shownCount: 0, tries };
}

/** It was in front of her twice and she did not use it: a shorter rest, not a try. */
export function markShown(concern: CognitionConcern, now: number): CognitionConcern {
  return { ...concern, mentionedAt: now, restUntil: now + CONCERN_REST_MS, shownCount: 0 };
}

const isLive = (item: LetGoConcern, now: number) => now - item.at < CONCERN_LET_GO_MS;

/** Moves what she tried twice without an answer out of her mind. */
export function letGoOfTried(cognition: CharacterCognition, now: number): CharacterCognition {
  const tried = cognition.concerns.filter((concern) => (concern.tries ?? 0) >= TRIES);
  if (!tried.length) return cognition;
  const kept = (cognition.letGo ?? []).filter((item) => isLive(item, now));
  return {
    ...cognition,
    concerns: cognition.concerns.filter((concern) => !tried.includes(concern)),
    letGo: [...kept, ...tried.map((concern) => ({ at: now, keywords: concern.keywords, text: concern.text }))].slice(-MAX_LET_GO),
  };
}

/** The user talks about it again: free to be on her mind once more. */
export function reopened(cognition: CharacterCognition, userText: string): CharacterCognition {
  const letGo = cognition.letGo ?? [];
  const left = letGo.filter((item) => !lineIsAbout(item, userText));
  return left.length === letGo.length ? cognition : { ...cognition, letGo: left };
}

/** Something she already said and may not start again, unless the user is the one bringing it up. */
export function alreadySaid(cognition: CharacterCognition, topic: Topic, now: number, userSaid = '') {
  if (userSaid && lineIsAbout(topic, userSaid)) return false;
  return cognition.concerns.some((concern) => Boolean(concern.saidAt) && topicsAlike(concern, topic))
    || (cognition.letGo ?? []).some((item) => isLive(item, now) && topicsAlike(item, topic));
}

/** What she brought up in the last two days and got no answer to, newest first. */
export function unansweredTopics(cognition: CharacterCognition, now: number): Topic[] {
  const recent = (at: number | undefined) => typeof at === 'number' && now - at < 2 * 24 * 60 * 60_000;
  return [
    ...cognition.concerns.filter((concern) => (concern.tries ?? 0) > 0 && recent(concern.saidAt)).map((concern) => ({ at: concern.saidAt ?? 0, concern })),
    ...(cognition.letGo ?? []).filter((item) => recent(item.at)).map((item) => ({ at: item.at, concern: item })),
  ].sort((left, right) => right.at - left.at).map((item) => item.concern);
}

/** For the moments she speaks first: named, because the chat right before her still shows it. */
export function describeUnanswered(cognition: CharacterCognition, now: number) {
  const topics = unansweredTopics(cognition, now).slice(0, 3);
  return topics.length
    ? `你这两天已经主动跟用户说过：${topics.map((topic) => topic.text).join('；')}。用户没接话，这次不要再说这些，换个说法也不行；没有别的想说就不说。`
    : '';
}

/**
 * For a reply. Hiding the concern is not enough: her own lines about it are still in the chat above,
 * and she came back to it in 11 of 14 answers to something else; told in general to let such things
 * be, in 10 of 15; told WHICH one, in 1 of 30 (real model, 12-28).
 * Left out when the user talks about it, or answers the line she just said about it ("好多了").
 */
export function describeLetBe(cognition: CharacterCognition, now: number, turn: { herLastLine: string; userText: string }) {
  const topics = unansweredTopics(cognition, now)
    .filter((topic) => !lineIsAbout(topic, turn.userText) && !lineIsAbout(topic, turn.herLastLine))
    .slice(0, 2);
  return topics.length
    ? `（${topics.map((topic) => `“${topic.text}”`).join('、')}：你已经主动提过，用户没接话，说明现在不想聊。这次回复里不要提，也不要拐到上面去（不问、不叮嘱、不打比方），只接用户现在说的话；除非用户这句话就是在说这件事。）`
    : '';
}
