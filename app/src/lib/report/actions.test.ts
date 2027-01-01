import { describe, expect, it } from 'vitest';
import { findActions } from './actions';
import type { PairDay, PairRecord } from './build';
import { addDays, parsePeriod } from './period';
import type { Counts } from './types';

const NOW = Date.parse('2026-12-31T03:00:00Z');
const week = parsePeriod({ type: 'week', from: '2026-12-21' }, NOW);
const november = parsePeriod({ type: 'month', from: '2026-11-01' }, NOW);
const zero: Counts = { bytes: 0, retransmissions: 0, timeouts: 0 };

const pair = (a: string, over: Partial<PairRecord> = {}): PairRecord => ({
  a, b: 'w:z/z', addresses: 0, pods: 0, billedCategory: null, billedBytes: 0, days: [],
  current: { ...zero, bytes: 1e8 }, prior: { ...zero, bytes: 1e8 }, usd: { current: 0, prior: 0 }, ...over,
});
/** A day with the given events, spread over the whole day unless told otherwise. */
const day = (name: string, over: Partial<PairDay>): PairDay => ({
  day: name, ...zero, timeoutBuckets: 0, timeoutSpan: over.timeouts ? [0, 287] : null,
  retransSpan: over.retransmissions ? [0, 287] : null, ...over,
});
const items = (pairs: PairRecord[], period = week) => {
  const { problems, changes } = findActions(pairs, period);
  return [...problems, ...changes];
};
const facts = (pairs: PairRecord[], period = week) => items(pairs, period).map((i) => [i.a, i.severity, ...i.kinds].join(' '));

describe('thresholds per day', () => {
  it('names a day over a threshold with at least 10 MB', () => {
    expect(facts([
      pair('w:warn', { days: [day('2026-12-27', { bytes: 1e9, retransmissions: 15 })] }), // over 10 per GB
      pair('w:critical', { days: [day('2026-12-27', { bytes: 1e9, timeouts: 11 })] }), // over twice 5 per GB
      pair('w:at', { days: [day('2026-12-27', { bytes: 1e9, retransmissions: 10, timeouts: 5 })] }),
      pair('w:small', { days: [day('2026-12-27', { bytes: 9e6, retransmissions: 500 })] }),
    ])).toEqual(['w:critical critical timeouts', 'w:warn warn retransmissions']);
  });

  it('is one item per pair, with the rates of its bad days and their first and last time', () => {
    const [item] = items([pair('w:a', {
      pods: 3,
      days: [
        day('2026-12-22', { bytes: 1e9, retransmissions: 30, retransSpan: [12, 200] }),
        day('2026-12-24', { bytes: 1e9, retransmissions: 5 }), // under the threshold
        day('2026-12-25', { bytes: 3e9, retransmissions: 50, timeouts: 21, timeoutSpan: [5, 100], retransSpan: [50, 60] }),
      ],
    })]);
    expect(item).toMatchObject({ kinds: ['retransmissions', 'timeouts'], severity: 'critical', badDays: 2, pods: 3, retransRate: 20, timeoutRate: 7 });
    expect(new Date(item.first!).toISOString()).toBe('2026-12-21T16:00:00.000Z'); // 01:00 in Korea on the 22nd
    expect(new Date(item.last!).toISOString()).toBe('2026-12-24T23:20:00.000Z'); // the last timeout, 08:20 on the 25th
  });

  it('has each rate of the days over that threshold, so that it is never below it', () => {
    const [item] = items([pair('w:a', { days: [
      day('2026-12-21', { bytes: 1e9, timeouts: 6 }),
      ...[22, 23, 24, 25, 26, 27].map((d) => day(`2026-12-${d}`, { bytes: 1e10, retransmissions: 200, timeouts: 5 })),
    ] })]);
    expect(item).toMatchObject({ kinds: ['retransmissions', 'timeouts'], badDays: 7, retransRate: 20, timeoutRate: 6 });
  });

  it('is over when the last day was good, and says whether any day of the prior period was bad', () => {
    const bad = (name: string) => day(name, { bytes: 1e9, retransmissions: 30 });
    const [now, over] = items([
      pair('w:over', { days: [bad('2026-12-21'), bad('2026-12-26')] }), pair('w:now', { days: [bad('2026-12-20'), bad('2026-12-27')] }),
    ]);
    expect([now.a, now.ended, now.sinceBefore, now.badDays]).toEqual(['w:now', false, true, 1]);
    expect([over.a, over.ended, over.sinceBefore, over.badDays]).toEqual(['w:over', true, false, 2]);
    const known = (...days: string[]) => items([pair('w:a', { days: days.map(bad) })])[0].sinceBefore;
    expect([known('2026-12-14', '2026-12-27'), known('2026-12-20', '2026-12-25'), known('2026-12-21')]).toEqual([true, true, false]);
    // The first week of the archive: nobody knows what was before it.
    const first = parsePeriod({ type: 'week', from: '2026-07-13' }, NOW);
    expect(items([pair('w:a', { days: [bad('2026-07-13')] })], first)[0].sinceBefore).toBeNull();
    expect(items([pair('w:a', { days: [bad('2026-07-14')] })], first)[0].sinceBefore).toBeNull();
    // Bad before the period only: nothing to do now.
    expect(items([pair('w:past', { days: [bad('2026-12-20')] })])).toEqual([]);
  });
});

describe('lasting connection failures', () => {
  const failing = (buckets: number, over: Partial<PairDay> = {}) =>
    [pair('w:a', { days: [day('2026-12-27', { timeouts: buckets, timeoutBuckets: buckets, ...over })] })];

  it('go by the 5-minute buckets of a day with timeouts, whatever the traffic', () => {
    expect(facts(failing(11))).toEqual([]);
    expect(facts(failing(12))).toEqual(['w:a warn failure']);
    expect(facts(failing(71))).toEqual(['w:a warn failure']);
    expect(facts(failing(72))).toEqual(['w:a critical failure']);
  });

  it('have a rate only where there is enough traffic for one', () => {
    const rate = (bytes: number) => items(failing(72, { bytes }))[0].timeoutRate;
    expect([rate(0), rate(9.9e6), rate(1e7), rate(1e9)]).toEqual([null, null, 7200, 72]);
  });

  it('are none where the timeouts are few for the traffic', () => {
    expect(facts(failing(288, { bytes: 100e9 }))).toEqual([]);
    // Over the threshold it is a failure and not also a timeout item.
    expect(facts(failing(288, { bytes: 1e9 }))).toEqual(['w:a critical failure']);
    const both = [pair('w:a', { days: [
      day('2026-12-25', { bytes: 1e9, timeouts: 8, timeoutBuckets: 4 }), day('2026-12-27', { timeouts: 12, timeoutBuckets: 12 }),
    ] })];
    expect(facts(both)).toEqual(['w:a warn failure']);
    expect(items(both)[0]).toMatchObject({ timeoutRate: 20, retransRate: null }); // of both days
  });

  it('are critical for a short time too when the timeouts are far over the threshold', () => {
    expect(facts(failing(12, { bytes: 1e9, timeouts: 5000 }))).toEqual(['w:a critical failure']);
  });

  it('are the first finding of an item, whichever day comes first', () => {
    const [item] = items([pair('w:a', { days: [
      day('2026-12-21', { bytes: 1e9, retransmissions: 30 }), day('2026-12-27', { timeouts: 288, timeoutBuckets: 288 }),
    ] }), pair('w:b', { days: [day('2026-12-27', { bytes: 1e9, retransmissions: 9000 })] })]);
    expect([item.a, item.kinds]).toEqual(['w:a', ['failure', 'retransmissions']]);
  });

  it('come first, also before a critical threshold: a month of failures that began before it', () => {
    const days = Array.from({ length: 31 }, (_, i) => day(addDays('2026-10-31', i), { bytes: 6e8, timeouts: 220_000, timeoutBuckets: 288 }));
    const [first, second] = items([
      pair('w:one-day', { days: [day('2026-11-30', { bytes: 1e9, retransmissions: 9_000_000 })] }), pair('w:api', { pods: 4, days }),
    ], november);
    expect(second.a).toBe('w:one-day');
    expect(first).toMatchObject({ a: 'w:api', kinds: ['failure'], severity: 'critical', badDays: 30, sinceBefore: true, ended: false, pods: 4 });
    expect([new Date(first.first!).toISOString(), new Date(first.last!).toISOString()])
      .toEqual(['2026-10-31T15:00:00.000Z', '2026-11-30T14:55:00.000Z']);
  });
});

describe('changes of traffic and cost', () => {
  const traffic = (a: string, current: number, prior: number | null, b = 'w:z/z') =>
    pair(a, { b, current: { ...zero, bytes: current }, prior: prior === null ? null : { ...zero, bytes: prior } });

  it('name three times the traffic or half of it, from 1 GB on', () => {
    expect(facts([
      traffic('w:up', 3e9, 1e9), traffic('w:less-up', 2.9e9, 1e9), traffic('w:down', 1e9, 2e9), traffic('w:less-down', 1.1e9, 2e9),
      traffic('w:small', 9e8, 1e8),
    ])).toEqual(['w:up info surge', 'w:down info drop']);
  });

  it('compare a month with the daily mean of the month before', () => {
    expect(facts([traffic('w:up', 3.0e9, 1.03e9), traffic('w:not', 2.9e9, 1.03e9)], november)).toEqual(['w:up info surge']);
  });

  it('take a new or a missing pair only when both ends have a lasting name', () => {
    expect(facts([
      traffic('w:new', 2e9, 0), traffic('i:new', 2e9, 0), traffic('w:gone', 0, 2e9), traffic('w:node-gone', 0, 2e9, 'a:10.0.0.1'),
      traffic('w:outside', 2e9, 0, 'x:UNCLASSIFIED'), traffic('i:lasting', 9e9, 1e9),
    ])).toEqual(['i:lasting info surge', 'w:gone info drop', 'w:new info surge', 'w:outside info surge']);
  });

  it('are none without a prior period', () => {
    expect(facts([traffic('w:new', 9e9, null)], parsePeriod({ type: 'week', from: '2026-07-13' }, NOW))).toEqual([]);
  });

  it('name the three largest increases of cost of at least one cent', () => {
    const cost = (a: string, current: number, prior: number) => pair(a, { usd: { current, prior } });
    expect(facts([cost('w:1', 1, 0.5), cost('w:2', 5, 0), cost('w:3', 2, 1.9), cost('w:4', 0.5, 0.49), cost('w:5', 1, 3)]))
      .toEqual(['w:2 info cost', 'w:1 info cost', 'w:3 info cost']);
    expect(facts([cost('w:1', 0.009, 0)])).toEqual([]);
  });

  it('join the item of the same pair and leave its severity', () => {
    const [item] = items([pair('w:a', {
      current: { ...zero, bytes: 9e9 }, prior: { ...zero, bytes: 1e9 }, usd: { current: 1, prior: 0.1 },
      days: [day('2026-12-27', { bytes: 1e9, retransmissions: 15 })],
    })]);
    expect([item.severity, item.kinds]).toEqual(['warn', ['retransmissions', 'surge', 'cost']]);
  });
});

describe('which items the report shows, and in what order', () => {
  const over = (n: number, last: string, retransmissions = 90) =>
    Array.from({ length: n }, (_, i) => day(addDays(last, i - n + 1), { bytes: 1e9, retransmissions }));
  const failing = (last: string) => [day(last, { timeouts: 72, timeoutBuckets: 72 })];
  const names = (pairs: PairRecord[]) => findActions(pairs, week).problems.map((i) => i.a);

  it('failures, then critical before warning, then more events, however old the problem is', () => {
    expect(names([
      pair('w:warn', { days: over(5, '2026-12-27', 15) }), pair('w:new', { days: over(2, '2026-12-27') }),
      pair('w:one', { days: over(1, '2026-12-27', 9000) }), pair('w:six-hours', { days: failing('2026-12-27') }),
      pair('w:always', { days: over(9, '2026-12-27') }),
    ])).toEqual(['w:six-hours', 'w:one', 'w:always', 'w:new', 'w:warn']);
  });

  it('what is over comes last, but a big problem that is over is not lost behind small ones that go on', () => {
    const many = Array.from({ length: 20 }, (_, i) => pair(`w:${String(i).padStart(2, '0')}`, { days: over(5, '2026-12-27') }));
    const found = findActions([
      ...many, pair('w:small', { days: over(4, '2026-12-26') }), pair('w:over', { days: over(1, '2026-12-25', 5000) }),
      pair('w:failed', { days: failing('2026-12-23') }),
    ], week);
    expect([found.problems.length, found.problemCount]).toEqual([15, 23]);
    expect(found.problems.map((i) => i.a)).toEqual([...many.slice(0, 13).map((p) => p.a), 'w:failed', 'w:over']);
  });

  it('changes keep five of the fifteen places, and take the free ones', () => {
    const changed = Array.from({ length: 13 }, (_, i) =>
      pair(`w:change${i}`, { current: { ...zero, bytes: 9e9 + i }, prior: { ...zero, bytes: 1e9 } }));
    const bad = Array.from({ length: 13 }, (_, i) => pair(`w:bad${i}`, { days: over(5, '2026-12-27') }));
    const sizes = (pairs: PairRecord[]) => {
      const f = findActions(pairs, week);
      return [f.problems.length, f.problemCount, f.changes.length, f.changeCount];
    };
    expect(sizes([...bad, ...changed])).toEqual([10, 13, 5, 13]);
    expect(sizes([...bad.slice(0, 4), ...changed])).toEqual([4, 4, 11, 13]);
    expect(sizes([...bad, ...changed.slice(0, 1)])).toEqual([13, 13, 1, 1]);
    expect(findActions(changed, week).changes[0].a).toBe('w:change12');
  });

  it('the three largest increases of cost always have a place, also on a pair with a small problem', () => {
    const usd = (prior: number, current: number) => ({ usd: { current, prior } });
    const changed = Array.from({ length: 13 }, (_, i) =>
      pair(`w:change${i}`, { current: { ...zero, bytes: 9e9 + i }, prior: { ...zero, bytes: 1e9 } }));
    const bad = Array.from({ length: 13 }, (_, i) => pair(`w:bad${i + 10}`, { days: over(5, '2026-12-27') }));
    const found = findActions([
      ...bad, ...changed, pair('w:dear', usd(1, 3)), pair('w:dearer', usd(1, 4)), pair('w:fourth', usd(1, 1.5)),
      pair('w:small', { days: over(1, '2026-12-27', 15), ...usd(1, 2) }),
    ], week);
    expect(found.problems.map((i) => i.a)).toEqual([...bad.slice(0, 9).map((p) => p.a), 'w:small']);
    expect(found.changes.map((i) => i.a)).toEqual(['w:change12', 'w:change11', 'w:change10', 'w:dearer', 'w:dear']);
    expect([found.problemCount, found.changeCount]).toEqual([14, 15]);
  });
});

it('a pair without a prior value has no change and no beginning, although the period has a prior one', () => {
  const bad = day('2026-12-27', { bytes: 1e9, retransmissions: 30 });
  const unknown = { prior: null, usd: { current: 5, prior: null }, current: { ...zero, bytes: 9e9 } };
  expect(items([pair('w:a', unknown)])).toEqual([]);
  expect(items([pair('w:a', { ...unknown, days: [bad] })])).toMatchObject([{ kinds: ['retransmissions'], sinceBefore: null }]);
});
