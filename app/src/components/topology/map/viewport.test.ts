import { describe, expect, it } from 'vitest';
import { firstView, MIN_FIRST_ZOOM, reveal } from './viewport';

const room = (width: number, comfortable: number, max = 900) => ({ width, comfortable, max });

describe('firstView', () => {
  const map = { width: 800, height: 700 };

  it('shows the whole map and centres it when there is room', () => {
    const view = firstView(map, room(1000, 724));
    expect(view.zoom).toBe(1);
    expect(view.x).toBe(100);
    expect(view.y).toBe(12);
    expect(view.height).toBe(724);
  });

  it('shrinks to fit, but never below 92%', () => {
    expect(firstView(map, room(784, 900)).zoom).toBeCloseTo(0.95);
    expect(firstView(map, room(1000, 400)).zoom).toBe(MIN_FIRST_ZOOM);
    expect(MIN_FIRST_ZOOM).toBe(0.92);
  });

  it('starts at the top left corner when the map is larger', () => {
    const phone = firstView(map, room(358, 300, 500));
    expect(phone).toEqual({ x: 12, y: 12, zoom: 0.92, height: 500 });
  });

  it('grows on a large screen up to 125%', () => {
    expect(firstView({ width: 300, height: 200 }, room(1200, 800)).zoom).toBe(1.25);
  });

  it('has a usable answer for an empty map', () => {
    const view = firstView({ width: 0, height: 0 }, room(800, 700));
    expect(Object.values(view).every(Number.isFinite)).toBe(true);
  });
});

describe('reveal', () => {
  const size = { width: 400, height: 400 };
  const at = { x: 0, y: 0, zoom: 1 };

  it('does not move when the place is in view', () => {
    expect(reveal(at, size, { x: 20, y: 20, w: 100, h: 50 })).toBeNull();
  });

  it('moves by the smallest step, at the same zoom', () => {
    expect(reveal(at, size, { x: 500, y: 20, w: 100, h: 50 })).toEqual({ x: -212, y: 0, zoom: 1 });
    expect(reveal({ x: -300, y: 0, zoom: 1 }, size, { x: 100, y: 20, w: 100, h: 50 }))
      .toEqual({ x: -88, y: 0, zoom: 1 });
  });

  it('zooms out when the place is larger than the view', () => {
    const view = reveal(at, size, { x: 0, y: 0, w: 752, h: 50 })!;
    expect(view.zoom).toBeCloseTo(0.5);
    expect(view.x).toBeCloseTo(12);
  });
});
