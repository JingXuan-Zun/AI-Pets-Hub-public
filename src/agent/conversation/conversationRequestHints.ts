// “用你的浏览器查”: she has her own browser (the app's browser profile, also used by the
// chrome-devtools plugin). In long instructions she still reached for web_search although its
// description says not to (benchmark 2026-11-06), so the search itself sends her back.
// 12-03 (audit item 6): "去你那个浏览器里查一下" missed it; 那个 / 这个 may stand in between.
/**
 * “打开我常用的浏览器” / “打开浏览器”: the user's own browser. She opened hers instead and then ran
 * command after command to find out which one the user has, each asking for permission (12-24).
 */
export function asksForUsersBrowser(request: string | undefined) {
  const text = (request ?? '').replace(/[\s，,。.！!～~？?]/gu, '');
  if (HER_BROWSER_REQUEST.test(text)) return false;
  return /(?:我|平时|平常|常|默认)(?:自己)?(?:平时|平常|经常|最常|常|在|一直)*(?:用|使用)?的?(?:那个)?浏览器/u.test(text)
    || /^.{0,8}(?:打开|开一?下|启动|开个|开)(?:一下|下|个)?(?:电脑)?(?:上)?的?浏览器(?:吧|呗|啊|呀|哈|一下)?$/u.test(text);
}

export const HER_BROWSER_REQUEST = /(?:用|在|拿|通过|去)(?:你|她)(?:自己)?(?:那个|这个)?的?浏览器|(?:你|她)(?:自己)?(?:那个|这个)?的?浏览器(?:里|上)|自己的浏览器|打开网页(?:看|查|去)/u;
