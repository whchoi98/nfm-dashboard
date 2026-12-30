import { describe, expect, it } from 'vitest';
import type { Rect } from '@/lib/topology-map/layout';
import { freeSpot, linkPath } from './link-path';

const card = (x: number, y: number): Rect => ({ x, y, w: 132, h: 52 });
const covers = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('linkPath', () => {
  const left = card(0, 0);
  const right = card(200, 100);

  it('runs from the right side of the left card to the left side of the right one', () => {
    const path = linkPath(left, right);
    expect(path.start).toEqual({ x: 132, y: 26 });
    expect(path.end).toEqual({ x: 200, y: 126 });
    expect(path.mid.x).toBeCloseTo(166);
    expect(path.mid.y).toBeCloseTo(76);
    expect(path.d).toMatch(/^M132,26C/);
  });

  it('keeps its ends in the order of the cards it was given', () => {
    const path = linkPath(right, left);
    expect(path.start).toEqual({ x: 200, y: 126 });
    expect(path.end).toEqual({ x: 132, y: 26 });
  });

  it('bows out of the column between two cards that lie over each other', () => {
    const below = card(0, 180);
    const path = linkPath(left, below);
    expect(path.start).toEqual({ x: 132, y: 26 });
    expect(path.end).toEqual({ x: 132, y: 206 });
    expect(path.mid.x).toBeGreaterThan(132);
    // The last column has no room on its right.
    const inwards = linkPath(left, below, 'left');
    expect(inwards.start.x).toBe(0);
    expect(inwards.end.x).toBe(0);
    expect(inwards.mid.x).toBeLessThan(0);
  });
});

describe('freeSpot', () => {
  const size = { w: 48, h: 18 };
  const path = linkPath(card(0, 0), card(500, 300));

  it('takes the middle of the line when nothing is there', () => {
    expect(freeSpot(path, [], size)).toEqual({ x: path.mid.x, y: path.mid.y });
  });

  it('moves along the line to a place next to the obstacle', () => {
    const obstacle = card(path.mid.x - 66, path.mid.y - 26);
    const spot = freeSpot(path, [obstacle], size)!;
    expect(covers({ x: spot.x - 24, y: spot.y - 9, ...size }, obstacle)).toBe(false);
  });

  it('moves aside in a gap between two columns, but stays on the line', () => {
    // A curve close to its own column: a label in its middle would cover the cards.
    const column = [card(0, 0), card(0, 60), card(0, 120), card(202, 60)];
    const line = linkPath(column[0], column[2]);
    const wide = { w: 64, h: 18 };
    const spot = freeSpot(line, column, wide)!;
    const place = { x: spot.x - wide.w / 2, y: spot.y - wide.h / 2, ...wide };
    expect(column.some((o) => covers(place, o))).toBe(false);
    expect(line.mid.x).toBeGreaterThan(place.x);
    expect(line.mid.x).toBeLessThan(place.x + place.w);
  });

  it('can start at one end and stay near it', () => {
    const far = freeSpot(path, [], size, 'end')!;
    expect(path.end.x - far.x).toBeLessThan(80);
    const near = freeSpot(path, [], size, 'start')!;
    expect(near.x - path.start.x).toBeLessThan(80);
    // The whole near half is covered: the other half does not count.
    expect(freeSpot(path, [{ x: 300, y: 0, w: 400, h: 400 }], size, 'end')).toBeNull();
  });

  it('gives no place when all of the line is covered', () => {
    expect(freeSpot(path, [{ x: 0, y: 0, w: 700, h: 400 }], size)).toBeNull();
  });

  it('never returns a place that covers an obstacle', () => {
    let seed = 11;
    const next = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    let found = 0;
    for (let round = 0; round < 200; round++) {
      const obstacles = Array.from({ length: 12 }, () => card(next(700), next(500)));
      const line = linkPath(card(next(300), next(500)), card(next(300) + 400, next(500)));
      const spot = freeSpot(line, obstacles, size);
      if (!spot) continue;
      found++;
      const place = { x: spot.x - size.w / 2, y: spot.y - size.h / 2, ...size };
      expect(obstacles.some((o) => covers(place, o))).toBe(false);
    }
    expect(found).toBeGreaterThan(20);
  });
});
