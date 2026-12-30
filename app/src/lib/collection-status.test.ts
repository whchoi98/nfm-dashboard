import { expect, it } from 'vitest';
import { STALE_SECONDS, isStale } from './collection-status';

it('is stale only past 15 minutes, or when no cycle was recorded', () => {
  expect(STALE_SECONDS).toBe(900);
  expect(isStale({ cycleTs: 'x', stats: null, ageSeconds: 900 })).toBe(false);
  expect(isStale({ cycleTs: 'x', stats: null, ageSeconds: 901 })).toBe(true);
  expect(isStale({ cycleTs: null, stats: null, ageSeconds: null })).toBe(true);
});
