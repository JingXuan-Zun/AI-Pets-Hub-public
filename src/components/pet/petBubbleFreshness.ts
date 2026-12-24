// The bubble over her head is for what she just said (12-22, user: with the chat closed it showed
// the last line of yesterday's chat). Lines that were loaded with the saved history are old from the
// start; a line already shown is not shown again when the bubble is mounted anew.
const oldLines = new Set<string>();
const firstShownAt = new Map<string, number>();
const MAX_REMEMBERED = 200;

/** The chat was replaced as a whole (history loaded, messages deleted): its last lines are old. */
export function noteRestoredLines(lines: string[]) {
  oldLines.clear();
  lines.forEach((line) => { if (line.trim()) oldLines.add(line.trim()); });
}

/** She said this just now, even if she said the same words before. */
export function noteFreshLine(line: string) {
  oldLines.delete(line.trim());
  firstShownAt.delete(line.trim());
}

/** How much longer this line stays in the bubble; 0 = not shown. */
export function bubbleTimeLeft(line: string, hideDelayMs: number, now = Date.now()) {
  const key = line.trim();
  if (!key || oldLines.has(key)) return 0;
  const since = firstShownAt.get(key);
  if (since === undefined) {
    firstShownAt.set(key, now);
    if (firstShownAt.size > MAX_REMEMBERED) firstShownAt.delete(firstShownAt.keys().next().value!);
    return hideDelayMs;
  }
  return Math.max(0, hideDelayMs - (now - since));
}
