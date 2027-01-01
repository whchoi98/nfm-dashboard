import { describe, expect, it } from 'vitest';
import type { NfmSeries } from '../cw-metrics';
import { buildCloudWatch, buildCoverage, buildDaily, buildNamespaces, buildPairs, readPairs } from './build';
import { parsePeriod } from './period';

const NOW = Date.parse('2026-12-31T03:00:00Z');
const week = parsePeriod({ type: 'week', from: '2026-12-21' }, NOW);
const noPrior = parsePeriod({ type: 'week', from: '2026-07-13' }, NOW);
/** Rows as Athena gives them: texts. */
const rows = (...list: (string | number)[][]) => list.map((r) => r.map(String));

describe('buildCoverage', () => {
  const days = (from: number, buckets: number) =>
    Array.from({ length: 7 }, (_, i) => ['day', `2026-12-${from + i}`, buckets, '']);

  it('compares the received buckets with 288 a day', () => {
    const c = buildCoverage(rows(...days(14, 288), ...days(21, 144)), week);
    expect(c.buckets).toEqual({ current: { received: 1008, expected: 2016 }, prior: { received: 2016, expected: 2016 } });
    expect(buildCoverage(rows(['day', '2026-07-13', 288, '']), noPrior).buckets.prior).toBeNull();
  });

  it('names the 20 longest gaps in order of time and counts all', () => {
    const gap = (i: number, buckets: number) =>
      ['gap', new Date(Date.parse('2026-12-21T00:00:00Z') + i * 3_600_000).toISOString(), buckets, new Date(Date.parse('2026-12-21T00:00:00Z') + i * 3_600_000 + buckets * 300_000).toISOString()];
    const c = buildCoverage(rows(...Array.from({ length: 25 }, (_, i) => gap(24 - i, 25 - i))), week);
    expect([c.gapCount, c.gaps.length]).toEqual([25, 20]);
    expect(c.gaps[0]).toEqual({ from: Date.parse('2026-12-21T05:00:00Z'), buckets: 6, until: Date.parse('2026-12-21T05:30:00Z') });
    expect(c.gaps.map((g) => g.from)).toEqual([...c.gaps.map((g) => g.from)].sort((a, b) => a - b));
  });

  it('reads the times of Athena, which have no milliseconds or a zone in words', () => {
    const [gap] = buildCoverage(rows(['gap', '2026-12-21T05:00:00.000Z', 1, '2026-12-21T05:05:00Z']), week).gaps;
    expect([gap.from, gap.until]).toEqual([Date.parse('2026-12-21T05:00:00Z'), Date.parse('2026-12-21T05:05:00Z')]);
  });

  it('lists the monitors by name', () => {
    expect(buildCoverage(rows(['monitor', 'm-b', 10, ''], ['monitor', 'm-a', 20, '']), week).monitors)
      .toEqual([{ name: 'm-a', received: 20 }, { name: 'm-b', received: 10 }]);
  });

  it('names the clusters that have less than four fifths of the data of one of the periods', () => {
    const monitors: [string, string][] = [['m-blue', 'blue'], ['m-green', 'green'], ['m-new', 'new'], ['m-gone', 'gone'], ['m-none', 'none']];
    const answer = rows(
      ['monitor', 'm-blue', 2000, ''], ['before', 'm-blue', 1700, ''], ['monitor', 'm-green', 1700, ''], ['before', 'm-green', 1500, ''],
      ['monitor', 'm-new', 2000, ''], ['before', 'm-gone', 2016, ''], ['monitor', 'm-vpc', 10, ''],
    );
    expect(buildCoverage(answer, week, { only: false, monitors }).lacking).toEqual(['gone', 'green', 'new', 'none']);
    // Without a prior period only this one counts.
    expect(buildCoverage(answer, noPrior, { only: false, monitors }).lacking).toEqual(['gone', 'none']);
    expect(buildCoverage(answer, week)).not.toHaveProperty('lacking');
    // Two monitors of one cluster: the better one counts.
    expect(buildCoverage(answer, week, { only: true, monitors: [['m-new', 'blue'], ['m-blue', 'blue']] }).lacking).toEqual([]);
  });
});

describe('buildDaily', () => {
  const d = buildDaily(rows(
    ['2026-12-21', 'INTER_AZ', '1.5E9', 3, 1], ['2026-12-21', 'INTRA_AZ', 5e8, 1, 0], ['2026-12-23', 'INTRA_AZ', 1e9, 0, 2],
    ['2026-12-20', 'AMAZON_S3', 7e9, 9, 9],
  ), week);

  it('has every day of both periods, null for a day without any flow', () => {
    expect(d.days.current.map((r) => r.day)).toEqual(['21', '22', '23', '24', '25', '26', '27'].map((x) => `2026-12-${x}`));
    expect(d.days.current.slice(0, 3).map((r) => r.counts)).toEqual([
      { bytes: 2e9, retransmissions: 4, timeouts: 1 }, null, { bytes: 1e9, retransmissions: 0, timeouts: 2 },
    ]);
    expect([d.days.prior[0].day, d.days.prior[6].counts?.bytes]).toEqual(['2026-12-14', 7e9]);
  });

  it('adds up to the totals and to the categories, in the order of the other pages', () => {
    expect(d.totals).toEqual({
      current: { bytes: 3e9, retransmissions: 4, timeouts: 3 }, prior: { bytes: 7e9, retransmissions: 9, timeouts: 9 },
    });
    expect(d.categories.map((c) => [c.category, c.current.bytes, c.prior?.bytes])).toEqual([
      ['INTRA_AZ', 1.5e9, 0], ['INTER_AZ', 1.5e9, 0], ['AMAZON_S3', 0, 7e9],
    ]);
  });

  it('has nothing to compare with before the archive', () => {
    const first = buildDaily(rows(['2026-07-13', 'INTRA_AZ', 1, 0, 0]), noPrior);
    expect([first.days.prior, first.totals.prior, first.categories[0].prior]).toEqual([[], null, null]);
  });
});

describe('buildNamespaces', () => {
  const list = rows(
    ['shop', 5e9, 1, 0, 0, 0, 0], ['', 9e9, 0, 0, 8e9, 0, 0], ['old', 0, 0, 0, 1e9, 0, 0], ['other', 0, 0, 0, 0, 0, 0],
    ...Array.from({ length: 12 }, (_, i) => [`n${i}`, i + 1, 0, 0, 0, 0, 0]),
  );

  it('ranks by the traffic of the period and offers every name', () => {
    const n = buildNamespaces(list, week);
    expect(n.top.map((r) => r.namespace)).toEqual(['', 'shop', 'n11', 'n10', 'n9', 'n8', 'n7', 'n6', 'n5', 'n4']);
    // Without traffic in the scope a name is only an option.
    expect([n.count, n.options.length, n.options.includes('other'), n.options.includes('')]).toEqual([15, 15, true, false]);
    expect(n.top[1]).toEqual({ namespace: 'shop', current: { bytes: 5e9, retransmissions: 1, timeouts: 0 }, prior: { bytes: 0, retransmissions: 0, timeouts: 0 } });
  });
});

/** x, y, bytes, retransmissions, timeouts, inter_az, inter_vpc, inter_region, addresses, pods, days */
const pair = (x: string, y: string, bytes: number, r = 0, t = 0, billed = [0, 0, 0], addresses = 0, pods = 0, days = '') =>
  [x, y, bytes, r, t, ...billed, addresses, pods, days];

describe('readPairs', () => {
  it('puts the two periods of a pair together and reads its bad days', () => {
    const [p] = readPairs(
      rows(pair('w:a/x', 'x:UNCLASSIFIED', 4e9, 6, 9, [1e9, 2e9, 0], 6, 2, '2026-12-21|1.0E9|6.0|0.0|0|||3|280;2026-12-22|0.0|0.0|9.0|7|10|200||')),
      rows(pair('w:a/x', 'x:UNCLASSIFIED', 2e9, 0, 5, [1e9, 0, 0], 9, 1, '2026-12-20|0.0|0.0|5.0|5|0|40||')), week,
    );
    expect(p).toMatchObject({
      a: 'w:a/x', b: 'x:UNCLASSIFIED', addresses: 6, pods: 2, billedCategory: 'INTER_VPC', billedBytes: 3e9,
      current: { bytes: 4e9, retransmissions: 6, timeouts: 9 }, prior: { bytes: 2e9, retransmissions: 0, timeouts: 5 },
    });
    expect([p.usd.current, p.usd.prior]).toEqual([expect.closeTo(0.03), expect.closeTo(0.01)]);
    expect(p.days).toEqual([
      { day: '2026-12-20', bytes: 0, retransmissions: 0, timeouts: 5, timeoutBuckets: 5, timeoutSpan: [0, 40], retransSpan: null },
      { day: '2026-12-21', bytes: 1e9, retransmissions: 6, timeouts: 0, timeoutBuckets: 0, timeoutSpan: null, retransSpan: [3, 280] },
      { day: '2026-12-22', bytes: 0, retransmissions: 0, timeouts: 9, timeoutBuckets: 7, timeoutSpan: [10, 200], retransSpan: null },
    ]);
  });

  it('a pair of one period only has 0 in the other, and null without a prior period', () => {
    expect(readPairs(rows(pair('i:1', 'i:2', 5)), [], week)[0].prior).toEqual({ bytes: 0, retransmissions: 0, timeouts: 0 });
    expect(readPairs([], rows(pair('i:1', 'i:2', 5)), week)[0].current.bytes).toBe(0);
    const [alone] = readPairs(rows(pair('i:1', 'i:2', 5)), null, noPrior);
    expect([alone.prior, alone.usd]).toEqual([null, { current: 0, prior: null }]);
  });
});

describe('buildPairs', () => {
  it('has the ten largest of each kind and leaves out those with nothing of it', () => {
    const current = rows(
      ...Array.from({ length: 12 }, (_, i) => pair(`i:${String(i).padStart(2, '0')}`, 'x:UNCLASSIFIED', 100, i)),
      pair('i:cost', 'i:z', 1e9, 0, 3, [1e9, 0, 0]),
    );
    const p = buildPairs(readPairs(current, rows(pair('i:gone', 'i:z', 5)), week));
    expect([p.count, p.traffic.length, p.retransmissions.length, p.timeouts.length, p.cost.length]).toEqual([13, 10, 10, 1, 1]);
    expect(p.traffic.slice(0, 3).map((r) => r.a)).toEqual(['i:cost', 'i:00', 'i:01']); // equal ones by name
    expect(p.retransmissions[0].a).toBe('i:11');
    expect(p.cost[0]).toEqual({
      a: 'i:cost', b: 'i:z', addresses: 0, billedCategory: 'INTER_AZ', billedBytes: 1e9, usd: { current: 0.01, prior: 0 },
      current: { bytes: 1e9, retransmissions: 0, timeouts: 3 }, prior: { bytes: 0, retransmissions: 0, timeouts: 0 },
    });
  });
});

describe('buildCloudWatch', () => {
  const series = (metric: string, monitor: string, points: [string, number][]): Record<string, NfmSeries> =>
    ({ [`${metric}:${monitor}`]: { metric, monitor, timestamps: points.map(([t]) => t), values: points.map(([, v]) => v) } });

  it('has the round trip times and the hours with a problem of both periods', () => {
    expect(buildCloudWatch({
      ...series('RoundTripTime', 'm1', [['2026-12-20T14:00:00Z', 50], ['2026-12-20T15:00:00Z', 100], ['2026-12-21T00:00:00Z', 300]]),
      ...series('RoundTripTime', 'm2', [['2026-12-21T00:00:00Z', 200]]),
      ...series('HealthIndicator', 'm1', [['2026-12-20T14:00:00Z', 0], ['2026-12-21T00:00:00Z', 1], ['2026-12-21T01:00:00Z', 0]]),
      ...series('HealthIndicator', 'm2', [['2026-12-21T00:00:00Z', 1]]),
    }, week)).toEqual({
      rttP50: { current: 200, prior: 50 }, rttP95: { current: 300, prior: 50 }, degradedHours: { current: 1, prior: 0 },
    });
  });

  it('is not known when no monitor of today has a value for that time', () => {
    expect(buildCloudWatch({}, week)).toEqual({
      rttP50: { current: null, prior: null }, rttP95: { current: null, prior: null }, degradedHours: { current: null, prior: null },
    });
    expect(buildCloudWatch({}, noPrior).rttP50).toEqual({ current: null, prior: null });
  });
});

describe('readPairs with clusters that lack data', () => {
  const row = (a: string, b: string, bytes: number, clusters?: string) =>
    [a, b, bytes, 0, 0, bytes, 0, 0, 0, 0, '', ...(clusters === undefined ? [] : [clusters])].map(String);
  const read = (current: string[][], prior: string[][], lacking: string[]) => Object.fromEntries(
    readPairs(current, prior, week, lacking).map((p) => [`${p.a} ${p.b}`, [p.prior && p.prior.bytes, p.usd.prior]]));

  it('a pair of such a cluster has no prior value: it did not begin, it was not collected', () => {
    expect(read(
      [row('w:shop/a@new', 'w:shop/b@new', 5e9, 'new'), row('w:shop/a@blue', 'w:shop/b@blue', 5e9, 'blue'), row('i:1', 'x:UNCLASSIFIED', 5e9, ',new'), row('i:2', 'i:3', 5e9, '')],
      [row('w:shop/a@blue', 'w:shop/b@blue', 4e9, 'blue')], ['new'],
    )).toEqual({
      'w:shop/a@new w:shop/b@new': [null, null], 'w:shop/a@blue w:shop/b@blue': [4e9, 0.04],
      'i:1 x:UNCLASSIFIED': [null, null], 'i:2 i:3': [0, 0],
    });
  });

  it('a name without a cluster is left out as well: the monitor of all VPCs had it before the cluster got its own', () => {
    const prior = [row('w:shop/a', 'w:shop/b', 4e9, '')];
    expect(read([], prior, ['new'])).toEqual({ 'w:shop/a w:shop/b': [null, null] });
    expect(read([], prior, [])).toEqual({ 'w:shop/a w:shop/b': [4e9, 0.04] });
  });

  it('a name without a cluster that also has one is two names of one pair, whatever lacks data', () => {
    const current = [row('w:shop/a@blue', 'w:shop/b@blue', 5e9, 'blue'), row('w:shop/a', 'i:1', 1e9, 'green'), row('w:shop/c', 'i:1', 1e9, '')];
    expect(read(current, [row('w:shop/a@blue', 'w:shop/b@blue', 4e9, 'blue')], [])).toEqual({
      'w:shop/a@blue w:shop/b@blue': [4e9, 0.04], 'w:shop/a i:1': [null, null], 'w:shop/c i:1': [0, 0],
    });
  });

  it('with one chosen cluster all pairs are of it', () => {
    expect(read([row('w:shop/a', 'w:shop/b', 5e9)], [row('w:shop/a', 'w:shop/b', 1e9)], ['blue'])).toEqual({ 'w:shop/a w:shop/b': [null, null] });
  });

  it('the clusters do not get into the answer', () => {
    expect(buildPairs(readPairs([row('w:shop/a@blue', 'w:shop/b@blue', 5e9, 'blue')], null, noPrior, [])).traffic[0]).not.toHaveProperty('clusters');
  });
});
