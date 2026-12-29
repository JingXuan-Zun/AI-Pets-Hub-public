// Changing a few words of a file instead of writing all of it again (12-28). The old words have to
// be there exactly, and once: a guess in the wrong place is worse than asking again.

const MAX_PLACES = 500;
const clip = (text, max = 80) => (text.length > max ? `${text.slice(0, max)}…` : text);
const lineOf = (text, at) => text.slice(0, at).split('\n').length;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function exactPlaces(text, find) {
  const places = [];
  for (let at = text.indexOf(find); at >= 0 && places.length <= MAX_PLACES; at = text.indexOf(find, at + find.length)) places.push([at, at + find.length]);
  return places;
}

/** The same words with other line ends: \r\n, blanks at the end of a line, one more empty line. */
function loosePlaces(text, find) {
  if (!/\n/u.test(find.trim())) return [];
  const pattern = find.split(/[ \t]*\r?\n(?:[ \t]*\r?\n)*/u).map(escaped).join('[ \\t]*\\r?\\n(?:[ \\t]*\\r?\\n)*');
  return [...text.matchAll(new RegExp(pattern, 'gu'))].slice(0, MAX_PLACES + 1).map((match) => [match.index, match.index + match[0].length]);
}

const pairsOf = (text) => new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, index) => text.slice(index, index + 2)));

/** The line most like what she looked for, so she does not have to read the whole file again. */
function closestLine(text, find) {
  const wanted = pairsOf(find.split('\n').map((line) => line.trim()).find(Boolean)?.slice(0, 200) ?? '');
  if (!wanted.size) return null;
  let best = null;
  text.split('\n').slice(0, 20_000).forEach((raw, index) => {
    const line = raw.trim().slice(0, 400);
    const pairs = pairsOf(line);
    const same = [...wanted].filter((pair) => pairs.has(pair)).length;
    const score = (2 * same) / (wanted.size + pairs.size || 1);
    if (score > (best?.score ?? 0.4)) best = { line, number: index + 1, score };
  });
  return best;
}

/** Where the words are: one place, or every place with `all`. Says what to do when it cannot tell. */
function locate(text, { all, find }) {
  if (typeof find !== 'string' || !find) throw new Error('没有写要改的原文（find）。');
  const exact = exactPlaces(text, find);
  const places = exact.length ? exact : loosePlaces(text, find);
  if (!places.length) {
    const near = closestLine(text, find);
    throw new Error(`文件里没有「${clip(find.trim(), 60)}」这段原文。${near ? `最像的是第 ${near.number} 行：「${clip(near.line, 160)}」。下一步：照它原样写 find 再改一次。` : '下一步：先 read 这个文件，照原样抄要改的那几个字。'}`);
  }
  if (places.length > MAX_PLACES) throw new Error(`一共有 ${MAX_PLACES} 多处，太多了。下一步：把 find 写长一点。`);
  if (places.length > 1 && !all) {
    const lines = places.slice(0, 8).map(([at]) => `第 ${lineOf(text, at)} 行「${clip(text.slice(text.lastIndexOf('\n', at - 1) + 1).split('\n')[0].trim(), 40)}」`);
    throw new Error(`这段原文有 ${places.length} 处：${lines.join('、')}${places.length > 8 ? ' 等' : ''}。下一步：只改一处就把前后的字也写进 find；全都要改就写 all: true。`);
  }
  return places;
}

const change = (text, [from, to], next) => ({ after: next, before: text.slice(from, to), line: lineOf(text, from) });

/** A plain text file: every change in turn, each on the text as it is by then. */
function editText(text, edits) {
  const lineEnd = /\r\n/u.test(text) ? '\r\n' : '\n';
  const changes = [];
  let now = text;
  for (const edit of edits) {
    const next = String(edit.text ?? '').replace(/\r?\n/gu, lineEnd);
    const places = locate(now, edit);
    changes.push(...places.map((place) => change(now, place, next)));
    for (const [from, to] of [...places].reverse()) now = now.slice(0, from) + next + now.slice(to);
  }
  if (now === text) throw new Error('改完和原来一模一样，没有动。下一步：看看 text 是不是写成和 find 一样了。');
  return { changes, text: now };
}

module.exports = { change, editText, lineOf, locate };
