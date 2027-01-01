import { describe, expect, it } from 'vitest';
import type { NfmSeries } from './cw-metrics';
import {
  buildMonitorDetail,
  buildMonitorList,
  clusterNamer,
  clusterNames,
  metricsOf,
  parseMonitorConfig,
  parseMonitorsEnv,
  rttByMonitor,
  trafficSummary,
} from './monitors';

const series = (metric: string, monitor: string, values: number[], arn?: string): NfmSeries => ({
  metric,
  monitor,
  ...(arn ? { monitorArn: arn } : {}),
  timestamps: values.map((_, i) => new Date(1700000000000 + i * 300000).toISOString()),
  values,
});

const ARN = 'arn:aws:networkflowmonitor:ap-northeast-2:123456789012:monitor/m1';

const METRICS: Record<string, NfmSeries> = {
  'DataTransferred:m1': series('DataTransferred', 'm1', [100, 200, 300], ARN),
  'Retransmissions:m1': series('Retransmissions', 'm1', [1, 2, 3], ARN),
  'Timeouts:m1': series('Timeouts', 'm1', [0, 1, 0], ARN),
  'RoundTripTime:m1': series('RoundTripTime', 'm1', [400, 100, 300, 200], ARN),
  'HealthIndicator:m1': series('HealthIndicator', 'm1', [0, 0, 1], ARN),
  'DataTransferred:m2': series('DataTransferred', 'm2', [50]),
};

describe('trafficSummary (AWS traffic-summary semantics: avg/sum/sum/min)', () => {
  it('reduces avg / sum / sum / min + nearest-rank p50/p95', () => {
    const s = trafficSummary(METRICS, 'm1');
    expect(s.dataTransferredAvg).toBe(200); // mean(100,200,300)
    expect(s.retransmissionsSum).toBe(6);
    expect(s.timeoutsSum).toBe(1);
    expect(s.rttMin).toBe(100);
    expect(s.rttP50).toBe(200); // sorted [100,200,300,400], nearest-rank
    expect(s.rttP95).toBe(400);
  });

  it('returns null RTT stats and 0 sums when series are missing', () => {
    const s = trafficSummary(METRICS, 'm2');
    expect(s.dataTransferredAvg).toBe(50);
    expect(s.retransmissionsSum).toBe(0);
    expect(s.timeoutsSum).toBe(0);
    expect(s.rttMin).toBeNull();
    expect(s.rttP50).toBeNull();
    expect(s.rttP95).toBeNull();
  });
});

describe('buildMonitorList', () => {
  it('one row per monitor, latest NHI, DataTransferred sum + spark, sorted desc', () => {
    const list = buildMonitorList(METRICS, { m2: 'eks-blue' });
    expect(list.map((m) => m.name)).toEqual(['m1', 'm2']); // 600 > 50
    expect(list[0].nhi).toBe(1); // latest HealthIndicator value
    expect(list[0].dataTransferred).toBe(600);
    expect(list[0].spark).toEqual([100, 200, 300]);
    expect(list[0].cluster).toBeUndefined();
    expect(list[1].nhi).toBeNull(); // no HealthIndicator series
    expect(list[1].cluster).toBe('eks-blue');
  });

  it('returns [] for an empty metrics map', () => {
    expect(buildMonitorList({})).toEqual([]);
  });

  it('keeps a configured monitor without metrics, which is the one to look at, last and marked', () => {
    const config = parseMonitorConfig('m2=eks-blue,silent=eks-green,vpc=');
    const list = buildMonitorList(METRICS, { m2: 'eks-blue', silent: 'eks-green' }, config);
    expect(list.map((m) => [m.name, m.cluster, m.noData])).toEqual([
      ['m1', undefined, undefined], ['m2', 'eks-blue', undefined], ['silent', 'eks-green', true], ['vpc', undefined, true]]);
    expect(list[2].nhi).toBeNull();
  });

  it('has no data of a monitor that stopped: CloudWatch lists its metrics for two weeks more, without a value', () => {
    const metrics = { ...METRICS, 'DataTransferred:gone': series('DataTransferred', 'gone', []), 'HealthIndicator:gone': series('HealthIndicator', 'gone', []) };
    expect(buildMonitorList(metrics).map((m) => [m.name, m.noData])).toEqual([['m1', undefined], ['m2', undefined], ['gone', true]]);
  });

  it('carries retransmissions and timeouts sums', () => {
    const metrics = {
      'DataTransferred:m1': series('DataTransferred', 'm1', [1e9, 1e9]),
      'Retransmissions:m1': series('Retransmissions', 'm1', [3, 7]),
      'Timeouts:m1': series('Timeouts', 'm1', [1, 1]),
    };
    const [item] = buildMonitorList(metrics, { m1: 'clusterA' });
    expect(item.retransmissions).toBe(10);
    expect(item.timeouts).toBe(2);
  });

  it('defaults retransmissions/timeouts to 0 when those series are missing', () => {
    const list = buildMonitorList(METRICS);
    const m2 = list.find((m) => m.name === 'm2')!;
    expect(m2.retransmissions).toBe(0);
    expect(m2.timeouts).toBe(0);
  });
});

describe('buildMonitorDetail', () => {
  it('builds nhi + traffic + timelines + arn for a known monitor', () => {
    const d = buildMonitorDetail(METRICS, 'm1');
    expect(d).not.toBeNull();
    expect(d!.name).toBe('m1');
    expect(d!.nhi).toBe(1);
    expect(d!.monitorArn).toBe(ARN);
    expect(d!.traffic.dataTransferredAvg).toBe(200);
    expect(d!.nhiTimeline.points).toHaveLength(3);
    expect(d!.dataSeries.points).toHaveLength(3);
    expect(d!.dataSeries.points[0]).toEqual({
      t: new Date(1700000000000).toISOString(),
      v: 100,
    });
  });

  it('returns null when the monitor has no metrics at all', () => {
    expect(buildMonitorDetail(METRICS, 'nope')).toBeNull();
  });

  it('omits arn and yields empty NHI timeline when those series are absent', () => {
    const d = buildMonitorDetail(METRICS, 'm2');
    expect(d).not.toBeNull();
    expect(d!.monitorArn).toBeUndefined();
    expect(d!.nhi).toBeNull();
    expect(d!.nhiTimeline.points).toEqual([]);
  });
});

describe('parseMonitorsEnv', () => {
  it('parses a name=cluster comma list (trimming whitespace)', () => {
    expect(parseMonitorsEnv('m1=eks-a, m2=eks-b')).toEqual({ m1: 'eks-a', m2: 'eks-b' });
  });
  it('ignores malformed entries and handles undefined', () => {
    expect(parseMonitorsEnv(undefined)).toEqual({});
    expect(parseMonitorsEnv('plainname,=x,y=')).toEqual({});
  });
});

describe('rttByMonitor', () => {
  it('has the monitors with a measured RTT, the slowest first, with every point', () => {
    const rows = rttByMonitor({ ...METRICS,
      'RoundTripTime:m3': series('RoundTripTime', 'm3', [900]), 'RoundTripTime:m4': series('RoundTripTime', 'm4', []) });
    expect(rows.map(({ points, ...row }) => ({ ...row, n: points.length }))).toEqual([
      { name: 'm3', min: 900, p50: 900, p95: 900, n: 1 }, { name: 'm1', min: 100, p50: 200, p95: 400, n: 4 }]);
    expect(rows[1].points[0]).toEqual({ t: new Date(1700000000000).toISOString(), v: 400 });
  });
});

describe('the monitors of the configuration', () => {
  const ENV = 'nfm-eks-b=b=nfm-vpc-all, nfm-eks-a=a,nfm-vpc-all=,plain,=x';

  it('reads the cluster and the monitor that contains it', () => {
    expect(parseMonitorConfig(ENV)).toEqual([
      { name: 'nfm-eks-b', cluster: 'b', within: 'nfm-vpc-all' },
      { name: 'nfm-eks-a', cluster: 'a', within: null },
      { name: 'nfm-vpc-all', cluster: null, within: null },
      { name: 'plain', cluster: null, within: null },
    ]);
    expect(parseMonitorConfig(undefined)).toEqual([]);
    expect(parseMonitorsEnv(ENV)).toEqual({ 'nfm-eks-b': 'b', 'nfm-eks-a': 'a' });
  });

  it('metricsOf has the monitors of the configuration, or of one cluster', () => {
    const series = (monitor: string) => ({ [`Timeouts:${monitor}`]: { metric: 'Timeouts', monitor, timestamps: [], values: [] } });
    const metrics = { ...series('nfm-vpc-all'), ...series('nfm-eks-one'), ...series('nfm-eks-two'), ...series('somebody-elses') };
    const config = parseMonitorConfig('nfm-vpc-all=,nfm-eks-one=one,nfm-eks-two=two');
    const names = (cluster?: string | null, c = config) => Object.values(metricsOf(metrics, c, cluster)).map((s) => s.monitor);
    expect(names()).toEqual(['nfm-vpc-all', 'nfm-eks-one', 'nfm-eks-two']);
    expect(names('all')).toEqual(names());
    expect(names('two')).toEqual(['nfm-eks-two']);
    expect(names('gone')).toEqual([]);
    // Nothing configured: the monitors are discovered, so all of them count.
    expect(names(null, [])).toHaveLength(4);
  });

  it('lists each cluster once, by name', () => {
    expect(clusterNames(`${ENV},second-of-a=a`)).toEqual(['a', 'b']);
    expect(clusterNames('')).toEqual([]);
  });

  it('names clusters only where there are several', () => {
    const several = clusterNamer(ENV)!;
    expect([several('nfm-eks-a'), several('nfm-eks-b'), several('nfm-vpc-all'), several('other')]).toEqual(['a', 'b', undefined, undefined]);
    expect(clusterNamer('nfm-eks-a=a,nfm-vpc-all=')).toBeUndefined();
  });
});
