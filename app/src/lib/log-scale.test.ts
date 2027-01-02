import { expect, it } from 'vitest';
import { logScale } from './log-scale';

it('spans whole powers of ten around the values', () => {
  const { at, ticks } = logScale([3, 4000], 9);
  expect(ticks).toEqual([1, 10, 100, 1000, 10000]);
  expect([at(1), at(100), at(10000)]).toEqual([0, 50, 100]);
});

it('thins out the ticks of a long scale and keeps them inside of it', () => {
  const { at, ticks } = logScale([0.05, 2e6], 5);
  expect(ticks).toEqual([0.01, 1, 100, 10000, 1e6]);
  expect(ticks.every((v) => at(v) >= 0 && at(v) <= 100)).toBe(true);
});

it('has room also for one value, and for one that is a power of ten', () => {
  expect(logScale([100], 5).at(100)).toBe(0);
  expect(logScale([100], 5).ticks).toEqual([100, 1000]);
});
