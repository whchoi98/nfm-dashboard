import { expect, it } from 'vitest';
import { STALE_SECONDS, isStale, neverCollected } from './collection-status';

it('is stale only past 15 minutes, or when no cycle was recorded', () => {
  expect(STALE_SECONDS).toBe(900);
  expect(isStale({ cycleTs: 'x', stats: null, ageSeconds: 900 })).toBe(false);
  expect(isStale({ cycleTs: 'x', stats: null, ageSeconds: 901 })).toBe(true);
  expect(isStale({ cycleTs: null, stats: null, ageSeconds: null })).toBe(true);
});

it('is never collected only when /api/status answered without a cycle', () => {
  const data = { cycleTs: null, stats: null, ageSeconds: null };
  expect(neverCollected({ data, error: null })).toBe(true);
  expect(neverCollected({ data, error: 'boom' })).toBe(false);
  expect(neverCollected({ data: null, error: null })).toBe(false);
  expect(neverCollected({ data: { ...data, cycleTs: 'x' }, error: null })).toBe(false);
});
