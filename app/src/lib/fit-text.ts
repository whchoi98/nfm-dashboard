// Text in SVG has no layout: its width is estimated, so that server, browser and tests agree.

export const ELLIPSIS = '…';

/** Letters per width at 13px. */
export const charWidth = (c: string) => (c.charCodeAt(0) < 128 ? 7.4 : 12);

export const textWidth = (text: string, size = 13) =>
  Array.from(text).reduce((sum, c) => sum + charWidth(c), 0) * (size / 13);

/** The longest start of `text` that is at most `width` wide. */
export function prefix(chars: string[], width: number, size = 13): string {
  const room = width * (13 / size);
  let used = 0;
  let n = 0;
  while (n < chars.length && used + charWidth(chars[n]) <= room) used += charWidth(chars[n++]);
  return chars.slice(0, n).join('');
}

/** Under this many letters a cut name says nothing. */
const MIN_LETTERS = 4;

/** `text` for a place of `width`: shortened in the middle, because names differ at both ends, or nothing. */
export function fitText(text: string, width: number, size = 12): string {
  if (textWidth(text, size) <= width) return text;
  const chars = Array.from(text);
  const room = width - textWidth(ELLIPSIS, size);
  const tail = Array.from(prefix([...chars].reverse(), room / 2, size)).reverse().join('');
  const head = prefix(chars, room - textWidth(tail, size), size);
  return head.length + tail.length < MIN_LETTERS ? '' : `${head}${ELLIPSIS}${tail}`;
}
