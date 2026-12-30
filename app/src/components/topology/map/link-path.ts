// The curve of a link between two cards, and a place on it for its value. Pure, in map coordinates.
import type { Rect } from '@/lib/topology-map/layout';

export interface Point { x: number; y: number }
export interface LinkPath { d: string; start: Point; end: Point; mid: Point; at: (t: number) => Point }

/** Between cards of one column: how far the curve leaves it, a little more for a long way. */
const BOW = 24;
const BOW_MAX_EXTRA = 20;
const MIN_PULL = 24;

/**
 * From card to card, on the sides that face each other. Two cards of one column have no such
 * sides: their curve leaves and enters on the side `bow`, or it would run behind the cards between them.
 */
export function linkPath(a: Rect, b: Rect, bow: 'left' | 'right' = 'right'): LinkPath {
  const y1 = a.y + a.h / 2;
  const y2 = b.y + b.h / 2;
  const sameColumn = a.x < b.x + b.w && b.x < a.x + a.w;
  const toRight = sameColumn ? bow === 'right' : a.x < b.x;
  const start = { x: toRight ? a.x + a.w : a.x, y: y1 };
  const end = { x: sameColumn === toRight ? b.x + b.w : b.x, y: y2 };
  const pull = sameColumn
    ? BOW + Math.min(BOW_MAX_EXTRA, Math.abs(y2 - y1) / 12)
    : Math.max(MIN_PULL, Math.abs(end.x - start.x) / 2);
  const out = toRight ? pull : -pull;
  const c1 = { x: start.x + out, y: y1 };
  const c2 = { x: end.x + (sameColumn ? out : -out), y: y2 };
  const at = (t: number): Point => {
    const on = (p0: number, p1: number, p2: number, p3: number) =>
      (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3;
    return { x: on(start.x, c1.x, c2.x, end.x), y: on(start.y, c1.y, c2.y, end.y) };
  };
  return {
    d: `M${start.x},${start.y}C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`,
    start, end, mid: at(0.5), at,
  };
}

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The place nearest to the middle of the line where a label of `size` covers nothing; null when there is none. */
export function freeSpot(path: Pick<LinkPath, 'at'>, obstacles: Rect[], size: { w: number; h: number }): Point | null {
  for (let step = 0; step <= 46; step++) {
    // 0.5, then alternately a little further to each end.
    const t = 0.5 + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 0.02;
    const { x, y } = path.at(t);
    const place = { x: x - size.w / 2, y: y - size.h / 2, ...size };
    if (!obstacles.some((o) => overlap(place, o))) return { x, y };
  }
  return null;
}
