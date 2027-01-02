import { describe, expect, it } from 'vitest';
import { incidentBars, periodTicks } from './chart';
import type { IncidentRow } from './types';

const NOW = Date.parse('2026-12-31T06:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const row = (id: string, start: number, last: number, state: IncidentRow['state'] = 'stopped') =>
  ({ id, state, start: hoursAgo(start), last: hoursAgo(last) }) as IncidentRow;

describe('incidentBars', () => {
  it('runs from the first to the last time with the problem', () => {
    const { bars } = incidentBars([row('a', 12, 6)], 1, NOW);
    expect(bars).toEqual([{ id: 'a', lane: 0, left: 50, width: 25 }]);
  });

  it('gives two that overlap a line each, and uses a line again where it is free', () => {
    const { bars, lanes } = incidentBars([row('a', 20, 14), row('b', 18, 10), row('c', 8, 2)], 1, NOW);
    expect(bars.map((b) => [b.id, b.lane])).toEqual([['a', 0], ['b', 1], ['c', 0]]);
    expect(lanes).toBe(2);
  });

  it('has what goes on at the top', () => {
    const { bars } = incidentBars([row('old', 20, 2), row('open', 10, 0, 'active')], 1, NOW);
    expect(bars.map((b) => [b.id, b.lane])).toEqual([['open', 0], ['old', 1]]);
  });

  it('keeps a short one wide enough to see, also at the end of the period, and apart from the next', () => {
    const { bars } = incidentBars([row('a', 12, 12), row('b', 11.9, 11.9), row('c', 0, 0)], 1, NOW);
    expect(bars.every((b) => b.width >= 1 && b.left >= 0 && b.left + b.width <= 100)).toBe(true);
    expect(bars.map((b) => b.lane)).toEqual([0, 1, 0]);
  });

  it('starts at the edge what began before the period, and leaves out what was over by then', () => {
    const { bars, before } = incidentBars([row('long', 30, 12), row('over', 40, 30)], 1, NOW);
    expect(bars).toEqual([{ id: 'long', lane: 0, left: 0, width: 50 }]);
    expect(before).toBe(1);
  });
});

describe('periodTicks', () => {
  it('marks the Korean midnights of a week', () => {
    const ticks = periodTicks(7, NOW);
    expect(ticks.map((x) => x.label)).toEqual(['12-25', '12-26', '12-27', '12-28', '12-29', '12-30', '12-31']);
    // 15:00 in Korea: nine hours before the end of 168.
    expect(ticks.at(-1)!.left).toBeCloseTo(100 - (15 / 168) * 100);
  });

  it('marks clock times of a day, and few days of a quarter', () => {
    expect(periodTicks(1, NOW).map((x) => x.label)).toEqual(['16:00', '20:00', '00:00', '04:00', '08:00', '12:00']);
    expect(periodTicks(90, NOW).length).toBeLessThanOrEqual(8);
  });
});
