// TDD for the /api/kpis cross-monitor KPI reducers (§15.4 semantics
// applied fleet-wide): per-bucket combination across monitors, half-window
// deltaPct, RTT percentiles and worst-latest NHI.
import { describe, it, expect } from 'vitest';
import type { NfmSeries } from './cw-metrics';
import type { DnsAggregate, FlowEdge } from './types';
import {
  buildOverviewKpis,
  combineAcrossMonitors,
  errorRateSeries,
  halfWindowDeltaPct,
  kpiStatus,
  dnsCovers, dnsFromResolver, dnsState,
  dnsFailureRows,
  dnsFailStatus,
  dnsFleetFailRate,
  trafficByMonitor,
  trafficTotal,
  finishedValues,
} from './overview-metrics';
import { parseMonitorConfig } from './monitors';

const T = ['2026-07-10T00:00:00.000Z', '2026-07-10T00:05:00.000Z', '2026-07-10T00:10:00.000Z',
  '2026-07-10T00:15:00.000Z'];

function series(metric: string, monitor: string, timestamps: string[], values: number[]): NfmSeries {
  return { metric, monitor, timestamps, values };
}

describe('combineAcrossMonitors', () => {
  it('sums values per bucket across monitors, sorted by time', () => {
    const metrics = {
      'DataTransferred:a': series('DataTransferred', 'a', [T[1], T[0]], [20, 10]),
      'DataTransferred:b': series('DataTransferred', 'b', [T[0], T[2]], [1, 3]),
      'Timeouts:a': series('Timeouts', 'a', [T[0]], [99]), // other metrics ignored
    };
    expect(combineAcrossMonitors(metrics, 'DataTransferred', 'sum')).toEqual([11, 20, 3]);
  });

  it('leaves out a cluster monitor where the VPC monitor, which contains it, has a value', () => {
    const metrics = {
      'DataTransferred:nfm-eks-demo': series('DataTransferred', 'nfm-eks-demo', [T[0], T[1], T[2]], [5, 5, 5]),
      'DataTransferred:nfm-vpc-all': series('DataTransferred', 'nfm-vpc-all', [T[0], T[2]], [8, 5]),
      'DataTransferred:other': series('DataTransferred', 'other', [T[0]], [1]),
    };
    // T[1]: only the cluster monitor reported.
    expect(combineAcrossMonitors(metrics, 'DataTransferred', 'sum')).toEqual([9, 5, 5]);
  });

  it('adds a cluster monitor that counts more than the VPC monitor, so cannot be a part of it', () => {
    const metrics = {
      'Timeouts:nfm-eks-demo': series('Timeouts', 'nfm-eks-demo', [T[0]], [50]),
      'Timeouts:nfm-vpc-all': series('Timeouts', 'nfm-vpc-all', [T[0]], [7]),
    };
    expect(combineAcrossMonitors(metrics, 'Timeouts', 'sum')).toEqual([57]);
  });

  describe('with the containing monitors of the configuration', () => {
    const config = parseMonitorConfig('nfm-vpc-all=,nfm-eks-in=in=nfm-vpc-all,nfm-eks-out=out');
    const of = (monitor: string, values: number[], at = T.slice(0, values.length)) =>
      ({ [`Timeouts:${monitor}`]: series('Timeouts', monitor, at, values) });

    it('leaves out a cluster that the VPC monitor contains, also when it counts more, and adds one outside, also when it counts less', () => {
      const metrics = { ...of('nfm-vpc-all', [100, 100]), ...of('nfm-eks-in', [101, 5]), ...of('nfm-eks-out', [7, 200]) };
      expect(combineAcrossMonitors(metrics, 'Timeouts', 'sum', config)).toEqual([107, 300]);
    });

    it('counts a contained cluster where the VPC monitor has no value', () => {
      const metrics = { ...of('nfm-vpc-all', [100]), ...of('nfm-eks-in', [5, 6]) };
      expect(combineAcrossMonitors(metrics, 'Timeouts', 'sum', config)).toEqual([100, 6]);
      expect(combineAcrossMonitors(of('nfm-eks-in', [5, 6]), 'Timeouts', 'sum', config)).toEqual([5, 6]);
    });

    it('decides by the size as before while no monitor says what contains it', () => {
      const metrics = { ...of('nfm-vpc-all', [100]), ...of('nfm-eks-out', [7]) };
      expect(combineAcrossMonitors(metrics, 'Timeouts', 'sum', parseMonitorConfig('nfm-vpc-all=,nfm-eks-out=out'))).toEqual([100]);
    });
  });

  it('takes the per-bucket minimum when asked (RTT)', () => {
    const metrics = {
      'RoundTripTime:a': series('RoundTripTime', 'a', [T[0], T[1]], [500, 300]),
      'RoundTripTime:b': series('RoundTripTime', 'b', [T[0]], [200]),
    };
    expect(combineAcrossMonitors(metrics, 'RoundTripTime', 'min')).toEqual([200, 300]);
  });

  it('returns [] when the metric is absent', () => {
    expect(combineAcrossMonitors({}, 'DataTransferred', 'sum')).toEqual([]);
  });
});

describe('halfWindowDeltaPct', () => {
  it('compares the latest-half mean vs the prior-half mean as a percentage', () => {
    expect(halfWindowDeltaPct([1, 1, 3, 3])).toBe(200); // 3 vs 1 → +200%
    expect(halfWindowDeltaPct([4, 4, 2, 2])).toBe(-50); // 2 vs 4 → -50%
  });

  it('puts the middle bucket of an odd-length window in the latest half', () => {
    expect(halfWindowDeltaPct([1, 2, 3])).toBe(150); // prior [1], latest [2,3] → 2.5 vs 1
  });

  it('is null with fewer than 2 buckets or a zero prior-half mean', () => {
    expect(halfWindowDeltaPct([])).toBeNull();
    expect(halfWindowDeltaPct([5])).toBeNull();
    expect(halfWindowDeltaPct([0, 0, 7, 7])).toBeNull(); // no baseline to divide by
  });
});

describe('buildOverviewKpis', () => {
  const metrics: Record<string, NfmSeries> = {
    'DataTransferred:a': series('DataTransferred', 'a', T, [100, 100, 300, 300]),
    'DataTransferred:b': series('DataTransferred', 'b', T, [100, 100, 100, 100]),
    'Retransmissions:a': series('Retransmissions', 'a', [T[0], T[1]], [5, 7]),
    'Timeouts:b': series('Timeouts', 'b', [T[2]], [2]),
    'RoundTripTime:a': series('RoundTripTime', 'a', [T[0], T[1]], [900, 400]),
    'RoundTripTime:b': series('RoundTripTime', 'b', [T[0]], [700]),
    'HealthIndicator:a': series('HealthIndicator', 'a', [T[0], T[1]], [1, 0]),
    'HealthIndicator:b': series('HealthIndicator', 'b', [T[0], T[1]], [0, 1]),
  };

  it('applies §15.4 semantics fleet-wide: avg / sum / sum / min', () => {
    const r = buildOverviewKpis(metrics);
    // per-bucket sums: [200, 200, 400, 400] → avg 300
    expect(r.kpis.dataTransferred.value).toBe(300);
    expect(r.kpis.dataTransferred.spark).toEqual([200, 200, 400, 400]);
    expect(r.kpis.dataTransferred.deltaPct).toBe(100); // 400 vs 200
    expect(r.kpis.retransmissions.value).toBe(12);
    expect(r.kpis.retransmissions.spark).toEqual([5, 7]);
    expect(r.kpis.timeouts.value).toBe(2);
    // RTT: per-bucket min [700, 400] → value = min = 400
    expect(r.kpis.rtt.value).toBe(400);
    expect(r.kpis.rtt.spark).toEqual([700, 400]);
  });

  it('computes RTT percentiles over the pooled samples (nearest-rank)', () => {
    const r = buildOverviewKpis(metrics);
    expect(r.rttP50).toBe(700); // pooled sorted [400, 700, 900]
    expect(r.rttP95).toBe(900);
  });

  it('reports the worst (max) latest HealthIndicator across monitors', () => {
    expect(buildOverviewKpis(metrics).nhi).toBe(1); // a latest 0, b latest 1
  });

  it('degrades to nulls and empty sparks with no data', () => {
    const r = buildOverviewKpis({});
    for (const k of ['dataTransferred', 'retransmissions', 'timeouts', 'rtt'] as const) {
      expect(r.kpis[k]).toEqual({ value: null, deltaPct: null, spark: [] });
    }
    expect(r.rttP50).toBeNull();
    expect(r.rttP95).toBeNull();
    expect(r.nhi).toBeNull();
  });
});

describe('errorRateSeries', () => {
  it('errorRateSeries computes per-bucket retrans%/timeout% per GB, sorted by bucket', () => {
    const f = (bucket: string, metric: any, value: number): FlowEdge => ({ edgeHash: 'e', monitor: 'm',
      metric, category: 'INTRA_AZ', bucket, value, unit: 'x', a: {}, b: {}, traversedConstructs: [] });
    const flows = [
      f('2026-07-11T00:05:00Z', 'DATA_TRANSFERRED', 2e9), f('2026-07-11T00:05:00Z', 'RETRANSMISSIONS', 20),
      f('2026-07-11T00:00:00Z', 'DATA_TRANSFERRED', 1e9), f('2026-07-11T00:00:00Z', 'TIMEOUTS', 5),
    ];
    const s = errorRateSeries(flows);
    expect(s.map((p) => p.t)).toEqual(['2026-07-11T00:00:00Z', '2026-07-11T00:05:00Z']); // ascending
    expect(s[1].retransRate).toBeCloseTo(10, 6);   // 20 / 2GB
    expect(s[0].timeoutRate).toBeCloseTo(5, 6);    // 5 / 1GB
  });

  it('fills missing counters with 0 and guards zero-byte buckets (ratePerGb → 0)', () => {
    const f = (bucket: string, metric: FlowEdge['metric'], value: number): FlowEdge => ({
      edgeHash: 'e', monitor: 'm', metric, category: 'INTRA_AZ', bucket, value, unit: 'x',
      a: {}, b: {}, traversedConstructs: [] });
    // Bucket with bytes but no events → both rates 0; bucket with events but no bytes → guard to 0.
    const s = errorRateSeries([
      f('2026-07-11T00:00:00Z', 'DATA_TRANSFERRED', 1e9),
      f('2026-07-11T00:05:00Z', 'RETRANSMISSIONS', 8),
    ]);
    expect(s).toEqual([
      { t: '2026-07-11T00:00:00Z', retransRate: 0, timeoutRate: 0 },
      { t: '2026-07-11T00:05:00Z', retransRate: 0, timeoutRate: 0 },
    ]);
  });

  it('returns [] for no flows', () => {
    expect(errorRateSeries([])).toEqual([]);
  });
});

describe('DNS helpers', () => {
  const failure = (key: string, nxdomain: number, servfail: number, total: number) =>
    ({ key, label: key, nxdomain, servfail, total, failRate: (nxdomain + servfail) / total });
  const dns = (failures: ReturnType<typeof failure>[], enabled = true): DnsAggregate => ({
    enabled, failures, topDomains: [], queryTypes: [], resolution: { nodes: [], links: [] }, nameFlow: [],
    latency: { p50: 0, p90: 0, p95: 0, max: 0, count: 0 } });

  it('dnsFailStatus warns from 1% on and is critical from 5% on', () => {
    expect([0, 0.0099, 0.01, 0.0499, 0.05, 1].map(dnsFailStatus)).toEqual(['ok', 'ok', 'warn', 'warn', 'danger', 'danger']);
    expect(dnsFailStatus(null)).toBeUndefined();
  });

  it('dnsFleetFailRate is failures over queries, null when off or without queries', () => {
    expect(dnsFleetFailRate(dns([failure('shop', 3, 1, 100)]))).toBeCloseTo(0.04, 6);
    expect(dnsFleetFailRate(dns([failure('shop', 3, 1, 100)], false))).toBeNull();
    expect(dnsFleetFailRate(dns([]))).toBeNull();
    expect(dnsFleetFailRate(null)).toBeNull();
  });

  it('dnsFailureRows sorts by failure count, drops clean sources and marks client IPs', () => {
    const rows = dnsFailureRows(dns([
      failure('shop', 1, 1, 4), failure('10.0.1.5', 5, 0, 10), failure('fd00::12', 2, 1, 9),
      failure('clean', 0, 0, 10),
    ]));
    expect(rows.map((r) => [r.key, r.failures, r.isClientIp])).toEqual([
      ['10.0.1.5', 5, true], ['fd00::12', 3, true], ['shop', 2, false],
    ]);
    expect(rows[2].failRate).toBeCloseTo(0.5, 6);
  });

  it('dnsFailureRows takes the cluster from the name of a source', () => {
    const rows = dnsFailureRows(dns([failure('10.0.1.5@blue', 5, 0, 10), failure('shop@green', 2, 0, 4), failure('unknown', 1, 0, 4)]));
    expect(rows.map((r) => [r.label, r.name, r.cluster, r.isClientIp])).toEqual([
      ['10.0.1.5@blue', '10.0.1.5', 'blue', true], ['shop@green', 'shop', 'green', false], ['unknown', 'unknown', null, false]]);
  });

  it('dnsFailureRows keeps at most `limit` rows, 8 by default', () => {
    const many = dns(Array.from({ length: 12 }, (_, i) => failure(`ns${i}`, i + 1, 0, 20)));
    expect(dnsFailureRows(many)).toHaveLength(8);
    expect(dnsFailureRows(many, 2).map((r) => r.key)).toEqual(['ns11', 'ns10']);
  });
});

describe('errorRateSeries window rules', () => {
  const now = Date.parse('2026-12-30T12:07:00Z');
  const f = (hhmm: string, metric: FlowEdge['metric'], value: number): FlowEdge => ({
    edgeHash: 'e', monitor: 'm', metric, category: 'INTRA_AZ', bucket: `2026-12-30T${hhmm}:00Z`, value,
    unit: 'x', a: {}, b: {}, traversedConstructs: [] });
  const flows = [f('11:00', 'DATA_TRANSFERRED', 1e9), f('11:05', 'DATA_TRANSFERRED', 1e9),
    f('11:05', 'TIMEOUTS', 4), f('12:00', 'DATA_TRANSFERRED', 1e9)];

  it('keeps 5-minute points up to 3 h (12 buckets, the overview window, is unchanged)', () => {
    expect(errorRateSeries(flows, { buckets: 12, now })).toEqual(errorRateSeries(flows));
    expect(errorRateSeries(flows, { buckets: 36, now })).toHaveLength(3);
  });

  it('sums to hours above 3 h and drops the hour in progress', () => {
    expect(errorRateSeries(flows, { buckets: 288, now }))
      .toEqual([{ t: '2026-12-30T11:00:00Z', retransRate: 0, timeoutRate: 2 }]);
  });
});

describe('buildOverviewKpis at hour grain', () => {
  const now = Date.parse('2026-12-30T12:07:00Z');
  const H = ['2026-12-30T10:00:00.000Z', '2026-12-30T11:00:00.000Z', '2026-12-30T12:00:00.000Z']; // last is open
  const metrics: Record<string, NfmSeries> = {
    'DataTransferred:a': series('DataTransferred', 'a', H, [100, 300, 5]),
    'Retransmissions:a': series('Retransmissions', 'a', H, [10, 20, 3]),
    'Timeouts:a': series('Timeouts', 'a', H, [1, 3, 2]),
    'RoundTripTime:a': series('RoundTripTime', 'a', H, [900, 600, 200]),
  };

  it('hourly: the open hour is left out of spark, deltaPct and the DataTransferred mean, but kept in the Retransmissions and Timeouts sums', () => {
    const r = buildOverviewKpis(metrics, { hourly: true, now });
    expect(r.kpis.dataTransferred).toEqual({ value: 200, deltaPct: 200, spark: [100, 300] });
    expect(r.kpis.retransmissions).toEqual({ value: 33, deltaPct: 100, spark: [10, 20] });
    expect(r.kpis.timeouts).toEqual({ value: 6, deltaPct: 200, spark: [1, 3] });
  });

  it('keeps the open hour in the RTT value and percentiles only', () => {
    const r = buildOverviewKpis(metrics, { hourly: true, now });
    expect(r.kpis.rtt.value).toBe(200);
    expect(r.kpis.rtt.spark).toEqual([900, 600]);
    expect(r.kpis.rtt.deltaPct).toBeCloseTo(-100 / 3, 6);
    expect(r.rttP50).toBe(600);
    expect(r.rttP95).toBe(900);
  });

  it('with only the open hour: no DataTransferred value or spark, counters keep their sum', () => {
    const r = buildOverviewKpis({
      'DataTransferred:a': series('DataTransferred', 'a', [H[2]], [5]),
      'Retransmissions:a': series('Retransmissions', 'a', [H[2]], [3]),
    }, { hourly: true, now });
    expect(r.kpis.dataTransferred).toEqual({ value: null, deltaPct: null, spark: [] });
    expect(r.kpis.retransmissions).toEqual({ value: 3, deltaPct: null, spark: [] });
  });

  it('without opts counts every point', () => {
    expect(buildOverviewKpis(metrics).kpis.dataTransferred.spark).toEqual([100, 300, 5]);
  });
});

describe('the change of the KPIs over several clusters', () => {
  const at = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => new Date(Date.parse(T[0]) + (from + i) * 300_000).toISOString());
  const steady = (monitor: string, from: number, to: number, v: number) => ({
    [`DataTransferred:${monitor}`]: series('DataTransferred', monitor, at(from, to), at(from, to).map(() => v)),
    [`Timeouts:${monitor}`]: series('Timeouts', monitor, at(from, to), at(from, to).map(() => v / 10)),
  });
  const config = parseMonitorConfig('nfm-eks-one=one,nfm-eks-two=two,nfm-eks-in=in=nfm-vpc-all,nfm-vpc-all=');
  const of = (metrics: Record<string, NfmSeries>, monitors = config) => {
    const { kpis, notCompared } = buildOverviewKpis(metrics, { monitors });
    return [kpis.dataTransferred.value, kpis.dataTransferred.deltaPct, kpis.timeouts.deltaPct, notCompared];
  };

  it('leaves out a cluster that has just started or stopped, and says which', () => {
    expect(of({ ...steady('nfm-eks-one', 0, 12, 100), ...steady('nfm-eks-two', 7, 12, 900) })).toEqual([475, 0, 0, ['two']]);
    expect(of({ ...steady('nfm-eks-one', 0, 12, 100), ...steady('nfm-eks-two', 0, 8, 900) })).toEqual([700, 0, 0, ['two']]);
  });

  it('keeps one whose newest value is late, and one inside the VPC monitor, which has its traffic anyway', () => {
    const two = of({ ...steady('nfm-eks-one', 0, 12, 100), ...steady('nfm-eks-two', 0, 11, 100) });
    expect(two[3]).toBeUndefined();
    expect(of({ ...steady('nfm-vpc-all', 0, 12, 500), ...steady('nfm-eks-in', 9, 12, 400) })).toEqual([500, 0, 0, undefined]);
    // 15 minutes are three values, of which one is the newest.
    expect(of({ ...steady('nfm-eks-one', 0, 3, 100), ...steady('nfm-eks-two', 0, 2, 100) })[3]).toBeUndefined();
    expect(of({ ...steady('nfm-eks-one', 0, 3, 100), ...steady('nfm-eks-two', 1, 3, 100) })[3]).toEqual(['two']);
  });

  it('has no change when no cluster is left, and its own when one is looked at alone', () => {
    expect(of({ ...steady('nfm-eks-one', 0, 7, 100), ...steady('nfm-eks-two', 5, 12, 900) })).toEqual([expect.any(Number), null, null, ['one', 'two']]);
    expect(of(steady('nfm-eks-two', 7, 12, 900))).toEqual([900, 0, 0, undefined]);
  });

  it('changes nothing where one cluster is collected', () => {
    const one = parseMonitorConfig('nfm-eks-one=one,nfm-vpc-all=');
    const metrics = { ...steady('nfm-vpc-all', 0, 12, 100), ...steady('nfm-eks-one', 6, 12, 300) };
    expect(of(metrics, one)).toEqual([250, 300, 300, undefined]);
    expect(buildOverviewKpis(metrics, { monitors: one })).not.toHaveProperty('notCompared');
  });
});

describe('kpiStatus', () => {
  it('scales the 1 h thresholds to the range', () => {
    expect(kpiStatus(1_000, 1_000, 10_000, 12)).toBe('warn');
    expect(kpiStatus(1_000, 1_000, 10_000, 288)).toBe('ok'); // 24 h scales warn to 24,000
    expect(kpiStatus(null, 1_000, 10_000, 12)).toBeUndefined();
  });

  it('is danger at the scaled danger, and scales down below 1 h', () => {
    expect(kpiStatus(240_000, 1_000, 10_000, 288)).toBe('danger');
    expect(kpiStatus(250, 1_000, 10_000, 3)).toBe('warn');
    expect(kpiStatus(249, 1_000, 10_000, 3)).toBe('ok');
  });
});

describe('trafficByMonitor', () => {
  it('gives one DataTransferred series per monitor, by name, points ascending', () => {
    expect(trafficByMonitor({
      'DataTransferred:b': series('DataTransferred', 'b', [T[0]], [1]),
      'Timeouts:a': series('Timeouts', 'a', [T[0]], [9]),
      'DataTransferred:a': series('DataTransferred', 'a', [T[1], T[0]], [20, 10]),
    })).toEqual([
      { label: 'a', points: [{ t: T[0], v: 10 }, { t: T[1], v: 20 }] },
      { label: 'b', points: [{ t: T[0], v: 1 }] },
    ]);
  });
});

it('kpiStatus says ok for fewer than 5 events in a short range', () => {
  expect(kpiStatus(4, 1, 100, 3)).toBe('ok');
  expect(kpiStatus(5, 1, 100, 3)).toBe('warn');
});

it('dnsCovers: a cluster whose queries are not logged is not covered; an older collector does not say', () => {
  const dns = (clusters?: string[]) => ({ enabled: true, clusters }) as DnsAggregate;
  expect([dnsCovers(dns(['blue']), 'blue'), dnsCovers(dns(['blue']), 'green'), dnsCovers(dns([]), 'blue')]).toEqual([true, false, false]);
  expect([dnsCovers(dns(['blue']), 'all'), dnsCovers(dns(), 'green')]).toEqual([true, true]);
});

it('dnsState: no log at all, none of the cluster, a log without a query, and figures', () => {
  const dns = (enabled: boolean, clusters?: string[]) => ({ enabled, clusters }) as DnsAggregate;
  expect([dnsState(dns(false), 'all'), dnsState(dns(false), 'blue')]).toEqual(['off', 'off']);
  expect(dnsState(dns(false, ['green']), 'blue')).toBe('uncollected');
  expect(dnsState(dns(false, ['blue']), 'blue')).toBe('quiet');
  expect([dnsState(dns(true, ['blue']), 'blue'), dnsState(dns(true, ['blue']), 'all')]).toEqual(['data', 'data']);
});

it('dnsFromResolver: the figures are those of the Resolver log alone', () => {
  const dns = (coredns: number, resolver: number) => ({ bySource: { coredns: { count: coredns }, resolver: { count: resolver } } }) as DnsAggregate;
  expect([dnsFromResolver(dns(0, 9)), dnsFromResolver(dns(5, 9)), dnsFromResolver(dns(0, 0)), dnsFromResolver({} as DnsAggregate)]).toEqual([true, false, false, false]);
});

describe('trafficTotal', () => {
  const config = parseMonitorConfig('nfm-vpc-all,nfm-eks-in=in=nfm-vpc-all,nfm-eks-a=a,nfm-eks-b=b');
  const dayBefore = T.map((t) => t.replace('-10T', '-09T'));
  const of = (times: string[], values: Record<string, number[]>) => Object.fromEntries(Object.entries(values).map(([m, v]) =>
    [`DataTransferred:${m}`, series('DataTransferred', m, times.slice(0, v.length), v)]));

  it('is one line that counts a cluster once, with the same hours a day before on its time axis', () => {
    const now = of(T, { 'nfm-vpc-all': [10, 10, 10, 10], 'nfm-eks-in': [4, 4, 4, 4], 'nfm-eks-a': [1, 2, 3, 4] });
    const before = of(dayBefore, { 'nfm-vpc-all': [5, 5, 5, 5], 'nfm-eks-in': [4, 4, 4, 4], 'nfm-eks-a': [1, 1, 1, 1] });
    expect(trafficTotal(now, before, 1, config)).toEqual({
      points: T.map((t, i) => ({ t, v: 11 + i })), daysBefore: 1, before: T.map((t) => ({ t, v: 6 })), notBefore: [] });
  });

  it('names what has no data a day before, since the line is lower for that reason', () => {
    const now = of(T, { 'nfm-eks-a': [1, 1, 1, 1], 'nfm-eks-b': [9, 9, 9, 9] });
    const got = trafficTotal(now, of(dayBefore, { 'nfm-eks-a': [1, 1, 1, 1], 'nfm-eks-b': [9] }), 1, config);
    expect(got.notBefore).toEqual(['b']);
  });

  it('names a cluster inside another monitor only where that one is not counted', () => {
    const now = of(T, { 'nfm-vpc-all': [9, 9, 9, 9], 'nfm-eks-in': [4, 4, 4, 4] });
    const before = of(dayBefore, { 'nfm-vpc-all': [9, 9, 9, 9] });
    expect(trafficTotal(now, before, 1, config).notBefore).toEqual([]);
    expect(trafficTotal(now, before, 1, config.filter((m) => m.cluster === 'in')).notBefore).toEqual(['in']);
  });

  it('has no line to compare with when it could not be read, and an empty one when there is none', () => {
    const now = of(T, { 'nfm-eks-a': [1, 1, 1, 1] });
    expect(trafficTotal(now, null, 7, config)).toMatchObject({ daysBefore: 7, before: null, notBefore: [] });
    expect(trafficTotal(now, {}, 7, config)).toMatchObject({ before: [], notBefore: ['a'] });
  });
});

describe('finishedValues', () => {
  const metrics = (timestamps: string[]) => ({ 'DataTransferred:a': { metric: 'DataTransferred', monitor: 'a', timestamps, values: timestamps.map((_, i) => i) } });
  const left = (timestamps: string[], now: string, hourly: boolean) => finishedValues(metrics(timestamps), Date.parse(now), hourly)['DataTransferred:a'];

  it('leaves out five minutes that are not over, or whose last minutes may still be on the way', () => {
    const times = ['2026-12-31T12:02:00Z', '2026-12-31T12:07:00Z', '2026-12-31T12:12:00Z'];
    expect(left(times, '2026-12-31T12:14:59Z', false)).toMatchObject({ timestamps: times.slice(0, 1), values: [0] });
    expect(left(times, '2026-12-31T12:15:00Z', false)).toMatchObject({ timestamps: times.slice(0, 2), values: [0, 1] });
  });

  it('leaves out the hour in progress', () => {
    const times = ['2026-12-31T11:00:00Z', '2026-12-31T12:00:00Z'];
    expect(left(times, '2026-12-31T12:59:00Z', true).timestamps).toEqual(times.slice(0, 1));
  });
});
