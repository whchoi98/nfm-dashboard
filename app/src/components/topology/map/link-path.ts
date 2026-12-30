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

/** How far the line may pass beside the middle of its label, in parts of the width: it still runs through it. */
const ASIDE = [0, 0.2, -0.2, 0.4, -0.4];

/** 0.5, then alternately a little further to each end. */
const FROM_MIDDLE = Array.from({ length: 47 }, (_, i) => 0.5 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.02);
/** Away from the end of the line, as far as a value still belongs to the card there. */
const FROM_END = Array.from({ length: 16 }, (_, i) => 0.98 - i * 0.02);

/**
 * The first place on the line where a label of `size` covers nothing, from the middle outwards or
 * from one of its ends inwards; null when there is none.
 */
export function freeSpot(
  path: Pick<LinkPath, 'at'>, obstacles: Rect[], size: { w: number; h: number }, from: 'middle' | 'start' | 'end' = 'middle',
): Point | null {
  for (const t of from === 'middle' ? FROM_MIDDLE : FROM_END) {
    const { x, y } = path.at(from === 'start' ? 1 - t : t);
    for (const aside of ASIDE) {
      const center = x + aside * size.w;
      const place = { x: center - size.w / 2, y: y - size.h / 2, ...size };
      if (!obstacles.some((o) => overlap(place, o))) return { x: center, y };
    }
  }
  return null;
}
